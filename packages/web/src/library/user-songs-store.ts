// User-songs persistence + SONGS-registry maintenance — Phase 0d batch 51.
//
// Six entry points, all touching the same SONGS map + IndexedDB store:
//
//   - registerUserSong(record): promote a stored record into the
//     SONGS registry, building a blob URL OSMD can load. Performs
//     a lazy-migration step for old .mxl records that didn't cache
//     their unzipped XML text (Android Chrome was hanging on the
//     second blob fetch otherwise).
//
//   - loadAll(): read every record from IndexedDB and register each.
//     Returns the count loaded; logs and returns 0 on any DB failure
//     (the rest of the app still works without the user library).
//
//   - addFromBlob(blob, opts): detect MIME (.mxl vs .xml/.musicxml),
//     parse metadata, generate a unique id, auto-section the score,
//     persist the record, and register. Returns the persisted record.
//
//   - addFromUrl(url, opts): fetch with 30 s timeout + 20 MB size
//     guard, derive filename robustly (URL constructor handles bare
//     hosts / query / fragment), delegate to addFromBlob.
//
//   - rename(id, newTitle, newComposer): patch the IDB record + the
//     in-memory SONGS entry so the next render sees the new strings.
//
//   - remove(id): drop from IDB, revoke blob URLs, drop the SONGS
//     entry, drop per-song practice progress (otherwise the
//     localStorage row leaks forever).
//
// All math + parsing comes from @piano/core; this module only owns
// the persistence orchestration + the in-memory registry mutation.
//
// SONG IDENTITY (2026-12-05). An id used to be `usr_<time>_<random>`, minted
// per device — so the same score added on an iPad and in a browser was two
// different songs, and cloud sync (which keys progress by id) could never join
// them. Ids are now derived from WHAT the song is:
//   - a bundled library score → `lib_<file stem>`
//   - anything the player supplied → `usr_<first 16 hex of sha256(xml)>`
// Same score, same id, on every device. Adding a score that is already here
// returns the existing song instead of minting a twin. `canonicalizeIds()`
// moves records (and their progress) from the old scheme, once.

import { editStamp } from './edit-stamp';
import {
  bundledSongId,
  contentSongId,
  isBundledFileName,
  isCanonicalSongId,
  mergeSongProgress,
  pickSongId,
  rekeySongProgress,
  type SongLibraryEntry,
} from '@piano/core';

export interface UserSongRecord {
  id: string;
  title: string;
  composer: string;
  mxlBlob: Blob;
  xmlText?: string;
  mimeType: string;
  sectionDefs: unknown;
  addedAt: number;
  source?: string;
  /** Clock for title / composer / sectionDefs edits; cloud sync keeps the later
   *  one. Absent on records written before song sync (treated as `addedAt`). */
  updatedAt?: number;
  /** Set when the score is one the app bundles: another device then takes it
   *  from its own bundle instead of downloading it. */
  libraryFile?: string;
  /** sha256 of the score text, for a score the player supplied. */
  sha?: string;
}

export interface AddSongOpts {
  filename?: string;
  source?: string;
  titleOverride?: string;
  composerOverride?: string;
  /** The bundled library file this score is, when it is one. */
  libraryFile?: string;
}

export interface SongRegEntry {
  id: string;
  titleKey: string;
  composerKey: string;
  icon: string;
  mxlUrl: string;
  xmlUrl: string;
  _xmlText?: string;
  sectionDefs: unknown;
  notes: unknown;
  totalSec: number;
  sections: unknown[];
  playbackOrder: unknown[];
  _loaded: boolean;
  _loadingPromise: unknown;
  _isUser: boolean;
  _userTitle: string;
  _userComposer: string;
}

export interface UserSongsStoreUserDb {
  open(): Promise<{
    transaction(
      name: string,
      mode: IDBTransactionMode
    ): {
      objectStore(name: string): {
        get(id: string): IDBRequest;
      };
    };
  }>;
  all(): Promise<UserSongRecord[]>;
  put(record: UserSongRecord): Promise<void>;
  delete(id: string): Promise<void>;
}

export interface UserSongsStoreCoreFns {
  parseMusicXmlMetadata(xml: string): {
    title?: string;
    composer?: string;
    measureCount: number;
  };
  autoSectionDefs(xml: string, measureCount: number): unknown;
}

export interface UserSongsStorePracticeRef {
  progress?: {
    songs?: Record<string, unknown>;
    deletedSongs?: Record<string, number>;
    lastSongId?: string;
  } | null;
  /** True during a practice section. */
  enabled?: boolean;
}

export interface UserSongsStoreDeps {
  userDb: UserSongsStoreUserDb;
  /** IDB store name (matches `USER_DB_STORE`). */
  userDbStoreName: string;
  /** Unzip an .mxl blob to its inner MusicXML text (held by deps so
   *  the test stubs without dragging JSZip in). */
  unzipMxlToXmlText(blob: Blob): Promise<string>;
  /** Parse + auto-section helpers from @piano/core. */
  fns: UserSongsStoreCoreFns;
  /** Mutable SONGS registry — we read for rename/remove and write
   *  for register. */
  songs: Record<string, SongRegEntry>;
  /** Practice ref for progress mutation in remove(). Lazy because
   *  the legacy `practice` binding sits below this factory call. */
  getPractice: () => UserSongsStorePracticeRef;
  /** Persists practice progress after we mutate the per-song row. */
  savePracticeProgress: () => void;
  /** Per-URL-import limits. */
  urlTimeoutMs: number;
  maxBytes: number;
  /** Production: globals. Held by deps so happy-dom-less tests can
   *  pass thin stubs without polluting globalThis. */
  fetch: typeof fetch;
  AbortController: typeof AbortController;
  setTimeout: (fn: () => void, ms: number) => ReturnType<typeof setTimeout>;
  clearTimeout: (id: ReturnType<typeof setTimeout>) => void;
  /** Production: `URL`. Test passes a stub with createObjectURL +
   *  revokeObjectURL spies. */
  url: {
    createObjectURL(b: Blob): string;
    revokeObjectURL(s: string): void;
  };
  /** Production: `Date.now`. */
  now: () => number;
  /** Production: `Math.random`. */
  random: () => number;
  /** sha256 of a string as lowercase hex. Absent where SubtleCrypto is not
   *  available (an insecure origin): ids then fall back to the per-device random
   *  scheme and those songs simply do not sync. */
  sha256Hex?: (text: string) => Promise<string>;
  /** Which bundled library file has exactly this content: a name, or null for
   *  "none of them". Throws when it cannot tell (catalog unreachable), and the
   *  record is then left alone until the next start rather than misfiled. */
  findBundledFile?: (rec: { title: string }, xmlText: string) => Promise<string | null>;
  /** Called after the library changed on THIS device (add / rename / delete /
   *  re-key), so cloud sync can pick it up. Not called for changes sync applied. */
  onChanged?: () => void;
}

export interface UserSongsStore {
  register(record: UserSongRecord): Promise<SongRegEntry>;
  loadAll(): Promise<number>;
  addFromBlob(blob: Blob, opts?: AddSongOpts): Promise<UserSongRecord>;
  addFromUrl(url: string, opts?: AddSongOpts): Promise<UserSongRecord>;
  rename(id: string, newTitle: string, newComposer: string): Promise<void>;
  /** `fromSync` removes this device's copy only: the deletion was decided on
   *  another device and its tombstone is already in the merged progress. */
  remove(id: string, opts?: { fromSync?: boolean }): Promise<void>;
  /** Every stored record. */
  list(): Promise<UserSongRecord[]>;
  /** Apply a song that cloud sync brought from another device: create it from
   *  `xmlText`, or update the title / composer / section marks of one already
   *  here (pass null). Never reports back through `onChanged`. */
  applyFromSync(entry: SongLibraryEntry, xmlText: string | null): Promise<void>;
  /** Stamp a section-marks edit so the later edit wins across devices. */
  touch(record: UserSongRecord): void;
}

/** Strip a byte-order mark: the same score must hash the same whether it was
 *  read as a file (decoder drops the BOM) or unzipped (it does not). */
export function normalizeScoreText(xml: string): string {
  return xml.charCodeAt(0) === 0xfeff ? xml.slice(1) : xml;
}

const PLAIN_MIME = 'application/vnd.recordare.musicxml+xml';
const ZIP_MIME = 'application/vnd.recordare.musicxml+zip';

export function createUserSongsStore(deps: UserSongsStoreDeps): UserSongsStore {
  async function register(record: UserSongRecord): Promise<SongRegEntry> {
    const isMxl = record.mimeType !== PLAIN_MIME;
    let xmlText = record.xmlText;
    if (isMxl && !xmlText) {
      // Lazy migration: existing records (added before this fix)
      // didn't cache xmlText. Unzip on the fly now and persist for
      // next time.
      try {
        xmlText = await deps.unzipMxlToXmlText(record.mxlBlob);
        record.xmlText = xmlText;
        try {
          await deps.userDb.put(record);
        } catch {
          /* DB save best-effort */
        }
      } catch (e) {
        const msg = e instanceof Error ? e.message : String(e);

        console.warn('[UserSongs] mxl unzip failed for ' + record.id + ': ' + msg);
      }
    } else if (!isMxl && !xmlText) {
      // Plain .musicxml/.xml record — unwrap to text so the load
      // path is uniform.
      try {
        xmlText = await record.mxlBlob.text();
      } catch {
        /* fallthrough */
      }
    }
    // Re-register of an existing id (JSON re-import): revoke the previous
    // blob URLs before overwriting, or the multi-MB XML blobs leak for the
    // page's lifetime (remove() revokes; register was asymmetric).
    const prev = deps.songs[record.id];
    if (prev) {
      if (prev.xmlUrl?.startsWith('blob:')) deps.url.revokeObjectURL(prev.xmlUrl);
      if (prev.mxlUrl?.startsWith('blob:')) deps.url.revokeObjectURL(prev.mxlUrl);
    }
    // Always present OSMD with a plain-XML blob URL when we could
    // read xmlText; fall back to the raw blob URL only if unzip
    // failed.
    const url = xmlText
      ? deps.url.createObjectURL(new Blob([xmlText], { type: PLAIN_MIME }))
      : deps.url.createObjectURL(record.mxlBlob);
    const song: SongRegEntry = {
      id: record.id,
      titleKey: '__userTitle:' + record.id,
      composerKey: '__userComposer:' + record.id,
      icon: '🎵',
      // After unzip, the song carries an xml URL whether the source
      // was .mxl or .xml. The few branches that key off "is this a
      // user .mxl?" use _isUser instead now.
      mxlUrl: '',
      xmlUrl: url,
      _xmlText: xmlText || undefined,
      sectionDefs: record.sectionDefs,
      notes: null,
      totalSec: 0,
      sections: [],
      playbackOrder: [],
      _loaded: false,
      _loadingPromise: null,
      _isUser: true,
      _userTitle: record.title || record.id,
      _userComposer: record.composer || '',
    };
    deps.songs[record.id] = song;
    return song;
  }

  const isRetired = (id: string): boolean => {
    const deleted = deps.getPractice().progress?.deletedSongs;
    return !!deleted && Object.prototype.hasOwnProperty.call(deleted, id);
  };

  async function recordText(rec: UserSongRecord): Promise<string | null> {
    try {
      if (rec.xmlText) return rec.xmlText;
      return rec.mimeType === PLAIN_MIME
        ? await rec.mxlBlob.text()
        : await deps.unzipMxlToXmlText(rec.mxlBlob);
    } catch {
      return null;
    }
  }

  /**
   * Move records from the per-device random ids to canonical ones, together with
   * their progress. Runs on the stored records BEFORE they are registered, so a
   * tile never appears under an id that is about to change.
   *
   * Order per record, chosen so a crash between steps is repaired by rerunning:
   * write the record under its new id → move the progress (one synchronous
   * step) → delete the old record. A record left under the old id simply goes
   * through this again.
   */
  async function canonicalizeIds(all: UserSongRecord[]): Promise<UserSongRecord[]> {
    const sha256Hex = deps.sha256Hex;
    if (!sha256Hex || all.every((r) => isCanonicalSongId(r.id))) return all;
    const byId = new Map(all.map((r) => [r.id, r]));
    let changed = false;
    for (const rec of all) {
      if (isCanonicalSongId(rec.id)) continue;
      const practice = deps.getPractice();
      // Not loaded yet, or mid-section: leave everything for the next start.
      if (!practice.progress || practice.enabled) break;
      try {
        const raw = await recordText(rec);
        if (!raw) continue;
        const xmlText = normalizeScoreText(raw);
        const file =
          deps.findBundledFile && (rec.source === 'library' || rec.source === 'import')
            ? await deps.findBundledFile(rec, xmlText)
            : null;
        const sha = file ? undefined : await sha256Hex(xmlText);
        const newId = pickSongId(file ? bundledSongId(file) : contentSongId(sha!), isRetired);
        const oldId = rec.id;
        if (!byId.has(newId)) {
          const moved: UserSongRecord = {
            ...rec,
            id: newId,
            xmlText,
            updatedAt: rec.updatedAt ?? rec.addedAt,
          };
          if (file) moved.libraryFile = file;
          else moved.sha = sha;
          await deps.userDb.put(moved);
          byId.set(newId, moved);
        }
        const progress = deps.getPractice().progress;
        if (progress) {
          const next = rekeySongProgress(
            { ...progress, songs: progress.songs ?? {} },
            oldId,
            newId,
            deps.now(),
            (a, b) =>
              // Plain objects: the join builds null-prototype maps.
              JSON.parse(JSON.stringify(mergeSongProgress(a as never, b as never))) as unknown
          );
          progress.songs = next.songs;
          progress.deletedSongs = next.deletedSongs;
          if (next.lastSongId !== undefined) progress.lastSongId = next.lastSongId;
          deps.savePracticeProgress();
        }
        await deps.userDb.delete(oldId);
        byId.delete(oldId);
        changed = true;
        console.log('[UserSongs] re-keyed ' + oldId + ' → ' + newId);
      } catch (e) {
        console.warn('[UserSongs] re-key skipped for ' + rec.id + ':', (e as Error)?.message);
      }
    }
    if (changed) deps.onChanged?.();
    return Array.from(byId.values());
  }

  async function loadAll(): Promise<number> {
    try {
      const all = await canonicalizeIds(await deps.userDb.all());
      for (const rec of all) await register(rec);
      return all.length;
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);

      console.warn('[UserSongs] load failed:', msg);
      return 0;
    }
  }

  /** CONTENT FIRST, hints second. The bytes are ground truth; the MIME type
   *  and the filename are guesses, and a guess must never beat them.
   *
   *  [Bug fix 2026-07-26] The filename check used to run first, so ANY guessed
   *  name ending in `.mxl` forced the zip path. `addFromUrl`'s fallback name is
   *  literally `untitled.mxl`, and it fired for every relative URL (see the
   *  filename derivation below) — so all 36 plain `.musicxml` library scores
   *  were fed to JSZip and died with "Can't find end of central directory".
   *  Only the 22 genuinely-zipped `.mxl` entries worked. Sniffing first makes
   *  that whole class of bug impossible: a wrong name is now harmless. */
  async function detectIsMxl(blob: Blob, opts: { filename?: string }): Promise<boolean> {
    if (blob.size > 0) {
      try {
        // "PK" = the zip local-file-header signature; "<" (after an optional
        // BOM) = XML. Either one is conclusive on its own.
        const head = (await blob.slice(0, 8).text()).replace(/^\uFEFF/, '');
        if (head.startsWith('PK')) return true;
        if (head.trimStart().startsWith('<')) return false;
      } catch {
        /* slice can fail in odd polyfills — fall through to the hints */
      }
    }
    if (blob.type === ZIP_MIME) return true;
    if ((opts.filename || '').toLowerCase().endsWith('.mxl')) return true;
    return false;
  }

  async function addFromBlob(blob: Blob, opts: AddSongOpts = {}): Promise<UserSongRecord> {
    // ファイル選択経路（user-songs-ui.ts → addFromBlob）は addFromUrl の
    // ような事前チェックが無く無防備なので、URL 経路と同じサイズ上限を課す。
    if (blob.size > deps.maxBytes) {
      throw new Error('File too large (' + Math.round(blob.size / 1024 / 1024) + ' MB; max 20 MB)');
    }
    const isMxl = await detectIsMxl(blob, opts);
    const xmlText = normalizeScoreText(
      isMxl ? await deps.unzipMxlToXmlText(blob) : await blob.text()
    );
    const meta = deps.fns.parseMusicXmlMetadata(xmlText);
    if (meta.measureCount < 1) throw new Error('Score has no measures');
    // Identity from content (see the header). A deleted id is retired for good,
    // so a re-add takes the next generation (`~2`), the same on every device.
    const libraryFile =
      opts.libraryFile && isBundledFileName(opts.libraryFile) ? opts.libraryFile : undefined;
    let sha: string | undefined;
    let id: string;
    if (libraryFile) {
      id = pickSongId(bundledSongId(libraryFile), isRetired);
    } else if (deps.sha256Hex) {
      sha = await deps.sha256Hex(xmlText);
      id = pickSongId(contentSongId(sha), isRetired);
    } else {
      id = 'usr_' + deps.now().toString(36) + '_' + deps.random().toString(36).slice(2, 7);
    }
    if (deps.songs[id]?._isUser) {
      // Already in the library: that IS this song. No twin, progress intact.
      const existing = (await deps.userDb.all()).find((r) => r.id === id);
      if (existing) return existing;
    }
    const sectionDefs = deps.fns.autoSectionDefs(xmlText, meta.measureCount);
    const record: UserSongRecord = {
      id,
      title:
        opts.titleOverride || meta.title || (opts.filename || 'Untitled').replace(/\.[^.]+$/, ''),
      composer: opts.composerOverride || meta.composer || '',
      mxlBlob: blob,
      // Cached so registerUserSong + section-editor reload don't
      // have to re-unzip on every app start.
      xmlText,
      mimeType: isMxl ? ZIP_MIME : PLAIN_MIME,
      sectionDefs,
      addedAt: deps.now(),
      updatedAt: deps.now(),
      source: opts.source || 'upload',
    };
    if (libraryFile) record.libraryFile = libraryFile;
    if (sha) record.sha = sha;
    await deps.userDb.put(record);
    await register(record);
    deps.onChanged?.();
    return record;
  }

  async function addFromUrl(url: string, opts: AddSongOpts = {}): Promise<UserSongRecord> {
    const ctrl = new deps.AbortController();
    const timer = deps.setTimeout(() => ctrl.abort(), deps.urlTimeoutMs);
    let res: Response;
    try {
      res = await deps.fetch(url, { mode: 'cors', signal: ctrl.signal });
    } catch (e) {
      if (e && (e as { name?: string }).name === 'AbortError') {
        throw new Error('Download timed out (30s) — check connection and try again');
      }
      throw e;
    } finally {
      deps.clearTimeout(timer);
    }
    if (!res.ok) throw new Error('HTTP ' + res.status + ' fetching ' + url);
    const declared = parseInt(res.headers.get('content-length') || '0', 10);
    if (declared && declared > deps.maxBytes) {
      throw new Error('File too large (' + Math.round(declared / 1024 / 1024) + ' MB; max 20 MB)');
    }
    const blob = await res.blob();
    if (blob.size > deps.maxBytes) {
      throw new Error('File too large (' + Math.round(blob.size / 1024 / 1024) + ' MB; max 20 MB)');
    }
    // Robust filename derivation (URL constructor handles bare
    // hostnames, query strings, and fragments uniformly; the
    // previous split() chain returned an empty string for
    // `https://host` and broke meta lookup).
    //
    // [Bug fix 2026-07-26] The base matters. The bundled catalog hands us
    // RELATIVE urls (`assets/library/x.musicxml` — LIBRARY_BASE has no leading
    // slash on purpose, so it resolves the same under capacitor:// and https://),
    // and single-argument `new URL()` throws on those. Every library add
    // therefore fell into the catch and got the name `untitled.mxl`, which then
    // pushed plain XML down the zip path in detectIsMxl. A dummy base is enough
    // — we only want the last path segment, and an absolute url ignores it.
    let filename = opts.filename;
    if (!filename) {
      try {
        const path = new URL(url, 'file:///').pathname;
        filename = path.substring(path.lastIndexOf('/') + 1) || 'untitled.mxl';
      } catch {
        filename = 'untitled.mxl';
      }
    }
    return addFromBlob(blob, { ...opts, filename, source: opts.source || 'url' });
  }

  async function rename(id: string, newTitle: string, newComposer: string): Promise<void> {
    const db = await deps.userDb.open();
    const rec = await new Promise<UserSongRecord | undefined>((resolve, reject) => {
      const tx = db.transaction(deps.userDbStoreName, 'readonly');
      const r = tx.objectStore(deps.userDbStoreName).get(id);
      r.onsuccess = () => resolve(r.result as UserSongRecord | undefined);
      r.onerror = () => reject(r.error);
    });
    if (!rec) throw new Error('Song not found: ' + id);
    rec.title = newTitle;
    rec.composer = newComposer;
    rec.updatedAt = editStamp(rec, deps.now());
    await deps.userDb.put(rec);
    const song = deps.songs[id];
    if (song) {
      song._userTitle = newTitle;
      song._userComposer = newComposer;
    }
    deps.onChanged?.();
  }

  async function applyFromSync(entry: SongLibraryEntry, xmlText: string | null): Promise<void> {
    const existing = (await deps.userDb.all()).find((r) => r.id === entry.id);
    if (existing) {
      existing.title = entry.title || existing.title;
      existing.composer = entry.composer;
      if (entry.sectionDefs) existing.sectionDefs = entry.sectionDefs;
      existing.updatedAt = entry.updatedAt;
      await deps.userDb.put(existing);
      const song = deps.songs[entry.id];
      if (song) {
        song._userTitle = existing.title || entry.id;
        song._userComposer = existing.composer || '';
        if (JSON.stringify(song.sectionDefs) !== JSON.stringify(existing.sectionDefs)) {
          // Same reset the section editor does: the next select re-derives them.
          song.sectionDefs = existing.sectionDefs;
          song._loaded = false;
          song.sections = [];
        }
      }
      return;
    }
    if (xmlText === null) throw new Error('No score content for ' + entry.id);
    const text = normalizeScoreText(xmlText);
    const meta = deps.fns.parseMusicXmlMetadata(text);
    if (meta.measureCount < 1) throw new Error('Score has no measures');
    const record: UserSongRecord = {
      id: entry.id,
      title: entry.title || meta.title || entry.id,
      composer: entry.composer || '',
      mxlBlob: new Blob([text], { type: PLAIN_MIME }),
      xmlText: text,
      mimeType: PLAIN_MIME,
      sectionDefs: entry.sectionDefs ?? deps.fns.autoSectionDefs(text, meta.measureCount),
      addedAt: entry.addedAt || deps.now(),
      updatedAt: entry.updatedAt,
      source: 'sync',
    };
    if (entry.origin.kind === 'bundled') record.libraryFile = entry.origin.file;
    else record.sha = entry.origin.sha;
    await deps.userDb.put(record);
    await register(record);
  }

  async function remove(id: string, opts: { fromSync?: boolean } = {}): Promise<void> {
    await deps.userDb.delete(id);
    const song = deps.songs[id];
    if (song) {
      if (song.mxlUrl?.startsWith('blob:')) deps.url.revokeObjectURL(song.mxlUrl);
      if (song.xmlUrl?.startsWith('blob:')) deps.url.revokeObjectURL(song.xmlUrl);
      delete deps.songs[id];
    }
    // Also drop any per-song progress (otherwise the localStorage
    // row leaks forever), and record the deletion even when this device has no
    // row: another device may have one, and cloud sync would bring it back.
    // A deletion that arrived through sync is already recorded in the merged
    // progress; stamping it again here would read as a fresh local change.
    if (opts.fromSync) return;
    const progress = deps.getPractice().progress;
    if (progress) {
      if (progress.songs) delete progress.songs[id];
      (progress.deletedSongs ??= {})[id] = deps.now();
      deps.savePracticeProgress();
    }
    deps.onChanged?.();
  }

  return {
    register,
    loadAll,
    addFromBlob,
    addFromUrl,
    rename,
    remove,
    list: () => deps.userDb.all(),
    applyFromSync,
    touch(record) {
      record.updatedAt = editStamp(record, deps.now());
      deps.onChanged?.();
    },
  };
}
