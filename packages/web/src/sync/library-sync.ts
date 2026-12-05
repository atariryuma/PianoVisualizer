// Song-library sync: makes the songs a player added on one device appear on
// their others, as part of a cloud-sync cycle.
//
// Before this, sync carried progress only. A song added later existed on one
// device; on the others its progress arrived with no score to attach to, and
// adding the "same" song there minted a different id, so the two never met.
//
// What moves, and how (the standard shape: a small index + content-addressed
// blobs):
//   - `piano-visualizer-library.json` — the index (@piano/core
//     song-library-merge): id, title, composer, section marks, and an origin.
//   - A bundled library score is NOT uploaded. The index names the file and
//     every device takes it from its own bundle (works offline, costs nothing).
//   - A score the player supplied is uploaded once as `score-<sha256>.musicxml`.
//     The name is its content, so it is never rewritten, a download can be
//     verified, and two devices that add the same file upload the same thing.
//
// The index merge is a join, so there is no conflict prompt and a lost write
// heals on the next cycle. Deletion comes from the progress tombstones, which
// the progress half of the cycle has already merged.
//
// Self-healing rules, so no ordering between devices has to hold:
//   - A blob the index names but the cloud lacks is re-uploaded by any device
//     that has the content.
//   - A song this device cannot materialize yet (blob not uploaded yet, or an
//     older build that does not bundle the file) stays in the index, and is
//     simply tried again on a later cycle.

import {
  isCanonicalSongId,
  mergeSongLibraries,
  parseSongLibraryIndex,
  sameSongLibrary,
  songBlobName,
  SongLibraryTooNewError,
  type SongLibraryEntry,
  type SongLibraryIndex,
} from '@piano/core';
import type { UserSongRecord } from '../library/user-songs-store';

export const LIBRARY_INDEX_NAME = 'piano-visualizer-library.json';
/** A supplied score larger than this stays on its device. Real MusicXML for a
 *  piano piece is 0.1–3 MB; this bounds one request through the native bridge. */
export const MAX_SYNC_SCORE_CHARS = 6_000_000;
/** An unreferenced blob younger than this may belong to a device that has
 *  uploaded the score but not yet the index naming it. */
export const BLOB_GC_MIN_AGE_MS = 10 * 60 * 1000;

const BLOB_NAME_RE = /^score-[0-9a-f]{64}\.musicxml$/;

export interface RemoteFileInfo {
  name: string;
  /** Changes whenever the content does (checksum or modification stamp). */
  rev: string;
  modifiedAt: number;
}

/** Named text files in the player's private cloud folder. */
export interface CloudFileStore {
  list(): Promise<RemoteFileInfo[]>;
  /** null when there is no such file. */
  read(name: string): Promise<string | null>;
  write(name: string, text: string): Promise<void>;
  remove(name: string): Promise<void>;
}

export interface LibrarySyncStore {
  list(): Promise<UserSongRecord[]>;
  applyFromSync(entry: SongLibraryEntry, xmlText: string | null): Promise<void>;
  remove(id: string, opts: { fromSync: boolean }): Promise<void>;
}

export interface LibrarySyncDeps {
  store: LibrarySyncStore;
  /** Text of a score this build bundles. Rejects when it does not have it. */
  fetchBundled: (file: string) => Promise<string>;
  /** Absent where SubtleCrypto is unavailable: downloads are then not verified
   *  by this device, and it never uploads (it has no content-derived ids). */
  sha256Hex?: (text: string) => Promise<string>;
  /** True during a practice section: nothing is applied then. */
  isBusy: () => boolean;
  /** The song open in the song panel; it is not removed from under the player. */
  getCurrentSongId: () => string | null;
  /** Songs appeared, changed or went: redraw the tiles. */
  onApplied?: () => void;
  now?: () => number;
}

export interface LibrarySyncResult {
  /** Something was written to the cloud. */
  wrote: boolean;
  /** Songs on this device changed. */
  changedLocally: boolean;
  /** Songs in the index this device could not materialize this time. */
  pending: number;
  /** Something was held back (a section started, or it concerns the song the
   *  player has open); the caller should run again later. */
  deferred: boolean;
}

export interface LibrarySync {
  run(
    files: CloudFileStore,
    listing: RemoteFileInfo[],
    deleted: Record<string, unknown>,
    isStale: () => boolean
  ): Promise<LibrarySyncResult>;
}

/** The index entry for a stored record, or null for one that does not sync
 *  (a legacy per-device id, or a record with no known origin). */
export function entryOfRecord(rec: UserSongRecord): SongLibraryEntry | null {
  if (!isCanonicalSongId(rec.id)) return null;
  const origin: SongLibraryEntry['origin'] | null = rec.libraryFile
    ? { kind: 'bundled', file: rec.libraryFile }
    : rec.sha
      ? { kind: 'blob', sha: rec.sha, bytes: rec.xmlText?.length ?? 0 }
      : null;
  if (!origin) return null;
  return {
    id: rec.id,
    title: rec.title,
    composer: rec.composer,
    addedAt: rec.addedAt,
    updatedAt: rec.updatedAt ?? rec.addedAt,
    sectionDefs: rec.sectionDefs,
    origin,
  };
}

export function createLibrarySync(deps: LibrarySyncDeps): LibrarySync {
  const now = deps.now ?? (() => Date.now());

  /** The score text for an entry this device does not have, or null when it is
   *  not obtainable right now. */
  async function materialize(
    entry: SongLibraryEntry,
    files: CloudFileStore,
    remoteNames: ReadonlySet<string>
  ): Promise<string | null> {
    if (entry.origin.kind === 'bundled') {
      try {
        return await deps.fetchBundled(entry.origin.file);
      } catch {
        return null;
      }
    }
    const name = songBlobName(entry.origin.sha);
    if (!remoteNames.has(name)) return null;
    const text = await files.read(name);
    if (text === null) return null;
    if (deps.sha256Hex && (await deps.sha256Hex(text)) !== entry.origin.sha) {
      console.warn('[LibrarySync] content does not match its name, ignored:', entry.id);
      return null;
    }
    return text;
  }

  return {
    async run(files, listing, deleted, isStale) {
      const result: LibrarySyncResult = {
        wrote: false,
        changedLocally: false,
        pending: 0,
        deferred: false,
      };
      const remoteNames = new Set(listing.map((f) => f.name));

      let remote: SongLibraryIndex | null = null;
      if (remoteNames.has(LIBRARY_INDEX_NAME)) {
        const raw = await files.read(LIBRARY_INDEX_NAME);
        if (isStale()) return result;
        if (raw !== null) {
          let parsed: unknown = null;
          try {
            parsed = JSON.parse(raw);
          } catch {
            // Unreadable: rebuilt below from what the devices hold (it is a join).
          }
          try {
            remote = parseSongLibraryIndex(parsed);
          } catch (e) {
            if (e instanceof SongLibraryTooNewError) {
              // Written by a newer build: leave it alone until this one updates.
              console.warn('[LibrarySync] index is from a newer version, skipped');
              return result;
            }
            throw e;
          }
        }
      }

      const records = await deps.store.list();
      if (isStale()) return result;
      const local = new Map<string, UserSongRecord>();
      const localIndex: SongLibraryIndex = { version: 1, songs: {} };
      for (const rec of records) {
        const entry = entryOfRecord(rec);
        if (!entry) continue;
        local.set(rec.id, rec);
        localIndex.songs[rec.id] = entry;
      }
      const merged = mergeSongLibraries(localIndex, remote, deleted);

      /** A section started: apply nothing more this cycle. */
      let halted = false;
      const stop = (): boolean => {
        if (isStale()) return true;
        if (deps.isBusy()) {
          halted = true;
          result.deferred = true;
          return true;
        }
        return false;
      };

      // ── Cloud → this device ──
      for (const [id] of local) {
        if (!Object.prototype.hasOwnProperty.call(deleted, id)) continue;
        if (stop()) break;
        if (deps.getCurrentSongId() === id) {
          result.deferred = true;
          continue;
        }
        await deps.store.remove(id, { fromSync: true });
        local.delete(id);
        result.changedLocally = true;
      }
      for (const entry of Object.values(merged.songs)) {
        if (halted || isStale()) break;
        const rec = local.get(entry.id);
        try {
          if (rec) {
            const mine = localIndex.songs[entry.id];
            // Differs only when the join picked the other device's edit.
            if (entry.updatedAt !== mine.updatedAt || !sameEntry(entry, mine)) {
              if (stop()) break;
              if (deps.getCurrentSongId() === entry.id) {
                // New section marks would reset the sections of the open song.
                result.deferred = true;
                continue;
              }
              await deps.store.applyFromSync(entry, null);
              result.changedLocally = true;
            }
            continue;
          }
          const text = await materialize(entry, files, remoteNames);
          if (text === null) {
            result.pending++;
            continue;
          }
          if (stop()) break;
          await deps.store.applyFromSync(entry, text);
          result.changedLocally = true;
        } catch (e) {
          result.pending++;
          console.warn('[LibrarySync] could not apply ' + entry.id + ':', (e as Error)?.message);
        }
      }
      if (result.changedLocally) deps.onApplied?.();
      if (isStale()) return result;

      // ── This device → cloud ──
      // Blobs before the index, so the index never names content that was not
      // at least attempted. (If it still goes missing, see "self-healing".)
      for (const entry of Object.values(merged.songs)) {
        if (entry.origin.kind !== 'blob') continue;
        const name = songBlobName(entry.origin.sha);
        if (remoteNames.has(name)) continue;
        const text = local.get(entry.id)?.xmlText;
        if (!text || text.length > MAX_SYNC_SCORE_CHARS) continue;
        await files.write(name, text);
        if (isStale()) return result;
        remoteNames.add(name);
        result.wrote = true;
      }
      if (!sameSongLibrary(merged, remote)) {
        await files.write(LIBRARY_INDEX_NAME, JSON.stringify(merged));
        if (isStale()) return result;
        result.wrote = true;
      }

      // Blobs nothing refers to any more (their song was deleted).
      const referenced = new Set<string>();
      for (const entry of Object.values(merged.songs)) {
        if (entry.origin.kind === 'blob') referenced.add(songBlobName(entry.origin.sha));
      }
      for (const f of listing) {
        if (!BLOB_NAME_RE.test(f.name) || referenced.has(f.name)) continue;
        if (now() - f.modifiedAt < BLOB_GC_MIN_AGE_MS) continue;
        await files.remove(f.name).catch(() => undefined);
        if (isStale()) return result;
        result.wrote = true;
      }
      return result;
    },
  };
}

function sameEntry(a: SongLibraryEntry, b: SongLibraryEntry): boolean {
  return (
    a.title === b.title &&
    a.composer === b.composer &&
    JSON.stringify(a.sectionDefs) === JSON.stringify(b.sectionDefs)
  );
}
