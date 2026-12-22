// Cloud sync engine: keeps progress + device-independent prefs in the player's
// OWN cloud (iCloud / Google Drive). We store nothing and hold no account; the
// one server we run (the web sign-in relay) never sees this data.
//
// Opt-in, and nothing here touches the network until the player connects a
// provider: with no provider stored, every entry point returns immediately.
//
// One cycle: read remote → validate → merge → apply locally → write. The merge
// (@piano/core progress-merge) is an order-independent join, so there is no
// "which copy do you keep?" prompt and no dependency on conditional writes: a
// write that loses a race is healed on the next sync, because the losing device
// still holds its data. `lastSongId` / `lastSettings` are the local-first
// exceptions, documented there.
//
// WHEN it runs ("autosave"). The player never presses anything:
//   - a few seconds after any save (a finished section, a changed setting, a
//     song added / renamed / deleted),
//   - when the app comes to the foreground, goes to the background, or the
//     network comes back,
//   - and on a slow poll while the app is open, so two devices open at once
//     still converge. A poll is one cheap listing request: nothing is
//     downloaded unless something in the cloud actually changed.
//
// Three invariants the tests pin:
//   - Never applied during a practice section. `isBusy` is checked again after
//     the network read, since a section can start while the read is in flight.
//   - The merge + apply step is synchronous, so a save cannot land between
//     reading local state and replacing it.
//   - A remote document from a newer build is never overwritten.

import {
  CURRENT_SCHEMA_VERSION,
  creditMinutesToDevice,
  mergeMinutesLedgers,
  mergeProgress,
  sumMinutesLedger,
  type MinutesLedger,
  type PracticeProgress,
} from '@piano/core';
import { sanitizePrefs, type PrefsShape } from '../shell/prefs-storage';
import type { CloudFileStore, LibrarySync, RemoteFileInfo } from './library-sync';

export const CLOUD_DOC_VERSION = 1;
/** Far above any real save (the blob is bounded by song count × small buffers),
 *  and low enough that a corrupt or hostile file cannot exhaust memory. */
export const CLOUD_DOC_MAX_BYTES = 2 * 1024 * 1024;
/** Quiet time after a save before uploading. Saves come in bursts (a section
 *  end writes progress, stamps and minutes together) but are rare, so this only
 *  has to coalesce a burst — a long wait just widens the window in which closing
 *  the app loses the upload. It was 30 s. */
export const SYNC_DEBOUNCE_MS = 3_000;
/** How often an open, idle app asks the cloud "anything new?". One listing
 *  request; nothing else happens unless the answer is yes. */
export const SYNC_POLL_INTERVAL_MS = 60_000;
/** Retry cadence while a practice section holds sync back. */
export const SYNC_BUSY_RETRY_MS = 20_000;
export const SYNC_META_KEY = 'pianoViz_cloudSync';

/** Keys whose writes mean there is something new to sync. */
const WATCHED_KEYS: ReadonlySet<string> = new Set(['pianoViz_practice_v1', 'pianoViz_prefs']);

/** Prefs that follow the player between devices. Deliberately an accept-list: the
 *  rest describe THIS device (audioOffset*, inputSource, vol*, showScore, debug),
 *  and a latency calibrated on Bluetooth output is simply wrong on another iPad. */
export const SYNCED_PREF_KEYS = [
  'theme',
  'synesthesia',
  'lang',
  'noteNaming',
  'pianistName',
  'pianistCommitYear',
  'pianistAvatar',
  'noteSpeed',
  'judgeStrictness',
  'welcomeDismissed',
] as const satisfies ReadonlyArray<keyof PrefsShape>;

export type SyncedPrefs = Partial<Pick<PrefsShape, (typeof SYNCED_PREF_KEYS)[number]>>;

export type CloudProviderId = 'google' | 'icloud';

export interface CloudDoc {
  app: 'piano-visualizer';
  kind: 'cloud-sync';
  version: number;
  updatedAt: number;
  progress: unknown;
  minutesLedger: MinutesLedger;
  prefs: { values: SyncedPrefs; updatedAt: number };
}

export interface CloudProvider {
  id: CloudProviderId;
  /** Interactive sign-in. Only ever called from a player action. `reconnect`
   *  means this player has connected before, so the provider may skip the
   *  account chooser / consent it already has. */
  connect(opts?: { reconnect?: boolean }): Promise<void>;
  disconnect(): Promise<void>;
  /** The stored document as parsed JSON, or null when there is none yet. */
  read(): Promise<unknown>;
  write(doc: CloudDoc): Promise<void>;
  deleteRemote(): Promise<void>;
  /** Other named files beside the sync document (the song library). A provider
   *  without it syncs progress only. Its listing doubles as the cheap "did
   *  anything change?" check. */
  files?: CloudFileStore;
}

/** Thrown by a provider when the player has to sign in again. */
export class CloudAuthError extends Error {
  override name = 'CloudAuthError';
}
class CloudDocTooNewError extends Error {
  override name = 'CloudDocTooNewError';
}
class CloudDocInvalidError extends Error {
  override name = 'CloudDocInvalidError';
}

export type SyncState =
  | 'off'
  | 'idle'
  | 'syncing'
  /** Network or provider failure; retried on the next trigger. */
  | 'error'
  /** Sign-in expired; needs the player. */
  | 'needs-auth'
  /** The cloud copy came from a newer build. Sync stops rather than overwrite. */
  | 'needs-update'
  /** The cloud copy is unreadable. Not overwritten; the player can delete it. */
  | 'corrupt';

export interface SyncStatus {
  state: SyncState;
  providerId: CloudProviderId | null;
  lastSyncAt: number | null;
}

interface SyncMeta {
  providerId: CloudProviderId | null;
  deviceId: string;
  /** Local copy of the ledger, so a failed upload loses nothing. */
  ledger: MinutesLedger;
  /** Per-day totals last adopted. null = this device has not synced yet. */
  minutesBaseline: Record<string, number> | null;
  prefsBaseline: SyncedPrefs | null;
  prefsUpdatedAt: number;
  lastSyncAt: number | null;
}

export interface CloudSyncDeps {
  store: {
    loadJSON<T>(key: string, fallback: T): T;
    saveJSON(key: string, val: unknown): boolean;
  };
  providers: Partial<Record<CloudProviderId, CloudProvider>>;
  /** Live progress; null until boot has loaded it. */
  getProgress: () => PracticeProgress | null;
  /** Replace the live progress IN PLACE (it is a long-lived object) and persist. */
  applyProgress: (merged: PracticeProgress) => void;
  getPrefs: () => PrefsShape;
  /** Update the live prefs AND persist. Both matter: writing only to disk would
   *  let the next savePrefs overwrite it with the stale in-memory object, which
   *  then reads as a local change and wins everywhere. */
  applyPrefs: (values: SyncedPrefs) => void;
  /** True during a practice section. */
  isBusy: () => boolean;
  onStatusChange?: (status: SyncStatus) => void;
  /** Song-library half of a cycle. Absent: progress and prefs only. */
  library?: LibrarySync;
  /** Poll the cloud this often while in the foreground. Absent or 0: no poll. */
  pollIntervalMs?: number;
  now?: () => number;
  randomId?: () => string;
}

export interface CloudSync {
  /** Boot entry. Does nothing, including no network, unless already connected. */
  start(): void;
  /** Resolves true when the sync changed SETTINGS on this device — the ones read
   *  once at boot (language, theme), so the caller reloads. Progress and songs
   *  are applied live and need no reload; reloading for them cost a web player
   *  their just-acquired sign-in (the token lives in memory). */
  connect(id: CloudProviderId): Promise<boolean>;
  disconnect(): Promise<void>;
  /** Delete the cloud copy, then disconnect. Local data is untouched. */
  deleteCloudData(): Promise<void>;
  syncNow(): Promise<void>;
  /** Wire to the JSON store's onSaved. */
  noteSaved(key: string): void;
  /** The song library changed on this device (add / rename / delete). */
  noteLibraryChanged(): void;
  /** Wire to visibilitychange. */
  onForeground(): void;
  onBackground(): void;
  getStatus(): SyncStatus;
}

/** JSON with sorted keys: equal data compares equal whatever order it was built in. */
export function canonicalJson(v: unknown): string {
  return JSON.stringify(v, (_k, val: unknown) => {
    if (!val || typeof val !== 'object' || Array.isArray(val)) return val;
    const src = val as Record<string, unknown>;
    const out = Object.create(null) as Record<string, unknown>;
    for (const k of Object.keys(src).sort()) out[k] = src[k];
    return out;
  });
}

/** Sanitized subset of prefs that syncs. */
export function pickSyncedPrefs(raw: unknown): SyncedPrefs {
  const clean = sanitizePrefs(raw) as Record<string, unknown>;
  const out: Record<string, unknown> = {};
  for (const k of SYNCED_PREF_KEYS) {
    if (clean[k] !== undefined) out[k] = clean[k];
  }
  return out as SyncedPrefs;
}

/** Write synced values onto a prefs object; a synced key absent from `values` was
 *  cleared on the winning device, so it is cleared here too. Other keys stay. */
export function assignSyncedPrefs(target: PrefsShape, values: SyncedPrefs): void {
  const t = target as Record<string, unknown>;
  const v = values as Record<string, unknown>;
  for (const k of SYNCED_PREF_KEYS) {
    if (v[k] === undefined) delete t[k];
    else t[k] = v[k];
  }
}

/** Validate a downloaded document. Throws on one we must not merge or overwrite. */
export function parseCloudDoc(raw: unknown): CloudDoc {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    throw new CloudDocInvalidError('not an object');
  }
  const d = raw as Partial<CloudDoc>;
  if (d.app !== 'piano-visualizer' || d.kind !== 'cloud-sync') {
    throw new CloudDocInvalidError('not a sync document');
  }
  const version = Number(d.version);
  if (!Number.isFinite(version)) throw new CloudDocInvalidError('bad version');
  if (version > CLOUD_DOC_VERSION) throw new CloudDocTooNewError('document v' + version);
  const schema = (d.progress as { schemaVersion?: unknown } | null | undefined)?.schemaVersion;
  if (typeof schema === 'number' && schema > CURRENT_SCHEMA_VERSION) {
    throw new CloudDocTooNewError('progress schema v' + schema);
  }
  if (JSON.stringify(raw).length > CLOUD_DOC_MAX_BYTES) {
    throw new CloudDocInvalidError('too large');
  }
  const prefs = d.prefs as { values?: unknown; updatedAt?: unknown } | undefined;
  return {
    app: 'piano-visualizer',
    kind: 'cloud-sync',
    version,
    updatedAt: typeof d.updatedAt === 'number' ? d.updatedAt : 0,
    progress: d.progress ?? null,
    minutesLedger: mergeMinutesLedgers(d.minutesLedger, null),
    prefs: {
      values: pickSyncedPrefs(prefs?.values),
      updatedAt:
        typeof prefs?.updatedAt === 'number' && Number.isFinite(prefs.updatedAt)
          ? prefs.updatedAt
          : 0,
    },
  };
}

export function createCloudSync(deps: CloudSyncDeps): CloudSync {
  const now = deps.now ?? (() => Date.now());
  const randomId = deps.randomId ?? (() => globalThis.crypto.randomUUID());

  const meta = loadMeta();
  let state: SyncState = meta.providerId ? 'idle' : 'off';
  let inFlight: Promise<boolean> | null = null;
  let dirty = false;
  let timer: ReturnType<typeof setTimeout> | null = null;
  /** Bumped by disconnect/delete, so a cycle in flight abandons its work. */
  let generation = 0;
  /** Our own apply also goes through saveJSON; that is not a new local change. */
  let applying = false;
  /** "Delete cloud copy" is running: an upload now would recreate the file. */
  let deleting = false;
  /** Fingerprint of the cloud folder after the last cycle that wrote nothing.
   *  A poll that sees the same one has nothing to do. Memory only. */
  let lastRev: string | null = null;
  let pollTimer: ReturnType<typeof setInterval> | null = null;

  /** Order-independent fingerprint of a folder listing. */
  const revOf = (listing: RemoteFileInfo[]): string =>
    listing
      .map((f) => f.name + '@' + f.rev)
      .sort()
      .join('|');

  function stopPolling(): void {
    if (pollTimer !== null) clearInterval(pollTimer);
    pollTimer = null;
  }

  function startPolling(): void {
    const every = deps.pollIntervalMs ?? 0;
    if (every <= 0 || pollTimer !== null || !provider()) return;
    pollTimer = setInterval(() => {
      // Signed out or a newer-version document: polling cannot fix either.
      if (state === 'needs-auth' || state === 'needs-update' || state === 'corrupt') return;
      if (!deps.isBusy()) void runSync(true);
    }, every);
  }

  function loadMeta(): SyncMeta {
    const raw = deps.store.loadJSON<Partial<SyncMeta> | null>(SYNC_META_KEY, null) ?? {};
    return {
      providerId: raw.providerId ?? null,
      deviceId: typeof raw.deviceId === 'string' && raw.deviceId ? raw.deviceId : randomId(),
      ledger: mergeMinutesLedgers(raw.ledger, null),
      minutesBaseline: raw.minutesBaseline ?? null,
      prefsBaseline: raw.prefsBaseline ?? null,
      prefsUpdatedAt: typeof raw.prefsUpdatedAt === 'number' ? raw.prefsUpdatedAt : 0,
      lastSyncAt: typeof raw.lastSyncAt === 'number' ? raw.lastSyncAt : null,
    };
  }

  const saveMeta = (): void => {
    deps.store.saveJSON(SYNC_META_KEY, meta);
  };

  const getStatus = (): SyncStatus => ({
    state,
    providerId: meta.providerId,
    lastSyncAt: meta.lastSyncAt,
  });

  function setState(next: SyncState): void {
    state = next;
    deps.onStatusChange?.(getStatus());
  }

  const provider = (): CloudProvider | null =>
    meta.providerId ? (deps.providers[meta.providerId] ?? null) : null;

  function clearTimer(): void {
    if (timer !== null) clearTimeout(timer);
    timer = null;
  }

  function schedule(delayMs: number = SYNC_DEBOUNCE_MS): void {
    if (!provider() || timer !== null) return;
    timer = setTimeout(() => {
      timer = null;
      void syncNow();
    }, delayMs);
  }

  function resolvePrefs(remote: CloudDoc | null): { values: SyncedPrefs; updatedAt: number } {
    const local = pickSyncedPrefs(deps.getPrefs());
    if (meta.prefsBaseline === null) {
      // First sync: a fresh install's defaults must not outrank real settings, so
      // the cloud wins and this device only fills what the cloud lacks.
      if (remote)
        return { values: { ...local, ...remote.prefs.values }, updatedAt: remote.prefs.updatedAt };
      return { values: local, updatedAt: now() };
    }
    const changed = canonicalJson(local) !== canonicalJson(meta.prefsBaseline);
    // Always past the value this edit replaced: that one may carry the time of a
    // device whose clock runs ahead, and would otherwise keep undoing the edit.
    const localAt = changed ? Math.max(now(), meta.prefsUpdatedAt + 1) : meta.prefsUpdatedAt;
    if (remote && remote.prefs.updatedAt > localAt) return remote.prefs;
    return { values: local, updatedAt: localAt };
  }

  /** The synchronous step: merge, apply, record. Returns what to upload. */
  function mergeAndApply(
    local: PracticeProgress,
    remote: CloudDoc | null
  ): { doc: CloudDoc; changedLocally: boolean } {
    const known = mergeMinutesLedgers(meta.ledger, remote?.minutesLedger ?? null);
    // First sync: treat what the cloud already has as already counted. A restored
    // backup or a reconnect would otherwise credit the same minutes to this device
    // on top of the entry that earned them. The cost is under-crediting a same-day
    // session the first time a second device joins, which is the safer direction.
    const baseline = meta.minutesBaseline ?? sumMinutesLedger(known);
    const ledger = creditMinutesToDevice(known, meta.deviceId, local.minutesByDay ?? {}, baseline);

    const merged = mergeProgress(local, remote?.progress ?? null);
    const minutes: Record<string, number> = { ...sumMinutesLedger(ledger) };
    for (const [day, v] of Object.entries(local.minutesByDay ?? {})) {
      // Practice minutes never go down, whatever the cloud says.
      if (!(minutes[day] >= v)) minutes[day] = v;
    }
    merged.minutesByDay = minutes;
    // Plain objects from here on: the merge's null-prototype maps stay inside it.
    const plain = JSON.parse(JSON.stringify(merged)) as PracticeProgress;

    const prefs = resolvePrefs(remote);
    const localPrefs = pickSyncedPrefs(deps.getPrefs());
    const prefsChanged = canonicalJson(prefs.values) !== canonicalJson(localPrefs);
    const progressChanged = canonicalJson(plain) !== canonicalJson(local);

    applying = true;
    try {
      if (progressChanged) deps.applyProgress(plain);
      if (prefsChanged) deps.applyPrefs(prefs.values);
    } finally {
      applying = false;
    }

    meta.ledger = ledger;
    // A copy: the shell applies `plain` in place, so its minutes map becomes the live
    // one. Sharing it would move the baseline with every minute practised, and those
    // minutes would never be credited to this device.
    meta.minutesBaseline = { ...plain.minutesByDay };
    meta.prefsBaseline = prefs.values;
    meta.prefsUpdatedAt = prefs.updatedAt;
    saveMeta();

    return {
      doc: {
        app: 'piano-visualizer',
        kind: 'cloud-sync',
        version: CLOUD_DOC_VERSION,
        updatedAt: now(),
        progress: plain,
        minutesLedger: ledger,
        prefs,
      },
      // "Needs a reload" — see CloudSync.connect.
      changedLocally: prefsChanged,
    };
  }

  /** What a write is for: the document without its timestamp and without the
   *  fields every device keeps its own value of (see progress-merge.ts). Two open
   *  devices would otherwise take turns replacing each other's forever. */
  function comparable(doc: CloudDoc): string {
    const progress = { ...(doc.progress as PracticeProgress) };
    delete progress.lastSongId;
    progress.songs = Object.fromEntries(
      Object.entries(progress.songs ?? {}).map(([id, song]) => {
        const rest = { ...song };
        delete rest.lastSettings;
        return [id, rest];
      })
    );
    return canonicalJson({ ...doc, updatedAt: 0, progress });
  }

  /** A write that would change nothing is skipped, so an idle device is not
   *  generating traffic. */
  function sameContent(a: CloudDoc, b: CloudDoc | null): boolean {
    return b !== null && comparable(a) === comparable(b);
  }

  async function runCycle(p: CloudProvider, gen: number, poll: boolean): Promise<boolean> {
    const stale = (): boolean => gen !== generation;
    let changedLocally = false;
    try {
      let listing: RemoteFileInfo[] | null = null;
      if (p.files) {
        listing = await p.files.list();
        if (stale()) return false;
        // Nothing saved here, nothing changed there: done, in one request.
        if (poll && !dirty && lastRev !== null && revOf(listing) === lastRev) return false;
      }
      setState('syncing');
      const raw = await p.read();
      if (stale()) return false;
      const remote = raw == null ? null : parseCloudDoc(raw);
      const local = deps.getProgress();
      // A section may have started during the read. Nothing has been applied yet.
      if (deps.isBusy() || !local) {
        dirty = true;
        schedule(SYNC_BUSY_RETRY_MS);
        setState('idle');
        return false;
      }
      dirty = false;
      const result = mergeAndApply(local, remote);
      changedLocally = result.changedLocally;
      let wrote = false;
      if (!sameContent(result.doc, remote)) {
        if (stale()) return false;
        await p.write(result.doc);
        if (stale()) return false;
        wrote = true;
      }
      if (deps.library && p.files && listing) {
        // After the progress merge: its tombstones decide which songs are gone.
        const deleted = (result.doc.progress as PracticeProgress).deletedSongs ?? {};
        const lib = await deps.library.run(p.files, listing, deleted, stale);
        if (stale()) return false;
        if (lib.wrote) wrote = true;
        if (lib.deferred) {
          dirty = true;
          schedule(SYNC_BUSY_RETRY_MS);
        }
      }
      // After a write the folder no longer matches the listing we took, so the
      // next poll runs one full (and then write-free) cycle and records it.
      lastRev = wrote || !listing ? null : revOf(listing);
      meta.lastSyncAt = now();
      saveMeta();
      setState('idle');
      // A save that landed during the upload is covered by the next cycle.
      if (dirty) schedule();
      return changedLocally;
    } catch (e) {
      if (stale()) return false;
      dirty = true;
      if (e instanceof CloudAuthError) setState('needs-auth');
      else if (e instanceof CloudDocTooNewError) setState('needs-update');
      else if (e instanceof CloudDocInvalidError) setState('corrupt');
      else setState('error');
      console.warn('[CloudSync] sync failed:', (e as Error)?.name, (e as Error)?.message);
      return changedLocally;
    }
  }

  function runSync(poll = false): Promise<boolean> {
    if (inFlight) {
      // One at a time. Whatever triggered this is picked up by the next cycle.
      if (!poll) dirty = true;
      return inFlight;
    }
    const p = provider();
    if (!p) return Promise.resolve(false);
    if (deleting || deps.isBusy()) {
      dirty = true;
      schedule(SYNC_BUSY_RETRY_MS);
      return Promise.resolve(false);
    }
    clearTimer();
    const cycle = runCycle(p, generation, poll).finally(() => {
      if (inFlight === cycle) inFlight = null;
    });
    inFlight = cycle;
    return cycle;
  }

  async function syncNow(): Promise<void> {
    await runSync();
  }

  /** Back to "never synced" so a later connect starts clean. `deviceId` stays:
   *  the ledger row it names may still be in the cloud. */
  function forget(): void {
    generation++;
    inFlight = null;
    clearTimer();
    stopPolling();
    lastRev = null;
    dirty = false;
    meta.providerId = null;
    meta.ledger = {};
    meta.minutesBaseline = null;
    meta.prefsBaseline = null;
    meta.prefsUpdatedAt = 0;
    meta.lastSyncAt = null;
    saveMeta();
    setState('off');
  }

  return {
    start() {
      if (!provider()) return;
      void syncNow();
      startPolling();
    },
    async connect(id) {
      const next = deps.providers[id];
      if (!next) throw new Error('Unknown cloud provider: ' + id);
      // Signing in again to the provider already in use (an expired sign-in, or
      // a web reload, where the token lives in memory only) is NOT a new
      // connection. Keeping the baselines is what lets minutes practised and
      // settings changed while signed out count as this device's changes;
      // forgetting them made the cloud win and dropped the minutes' credit.
      const same = meta.providerId === id;
      await next.connect({ reconnect: same });
      if (!same) {
        if (meta.providerId) {
          await provider()
            ?.disconnect()
            .catch(() => undefined);
        }
        forget();
        meta.providerId = id;
        saveMeta();
      }
      setState('idle');
      startPolling();
      return runSync();
    },
    async disconnect() {
      const p = provider();
      forget();
      await p?.disconnect().catch((e: unknown) => {
        // The player asked to stop syncing, and it has stopped. A failed token
        // revocation must not leave them looking connected.
        console.warn('[CloudSync] disconnect cleanup failed:', (e as Error)?.message);
      });
    },
    async deleteCloudData() {
      const p = provider();
      if (!p) return;
      // Delete first: on failure the player stays connected and sees the error,
      // rather than believing the data is gone.
      deleting = true;
      try {
        // Let a cycle in flight end before deleting: its upload could land after
        // the delete and put the file back.
        const running = inFlight;
        generation++;
        await running;
        await p.deleteRemote();
      } catch (e) {
        // Still connected. The abandoned cycle left its work and state behind.
        dirty = true;
        if (state === 'syncing') setState('idle');
        schedule();
        throw e;
      } finally {
        deleting = false;
      }
      forget();
      await p.disconnect().catch(() => undefined);
    },
    syncNow,
    noteSaved(key) {
      if (applying || !WATCHED_KEYS.has(key) || !provider()) return;
      dirty = true;
      schedule();
    },
    noteLibraryChanged() {
      if (applying || !provider()) return;
      dirty = true;
      schedule();
    },
    onForeground() {
      if (!provider()) return;
      void syncNow();
      startPolling();
    },
    onBackground() {
      stopPolling();
      if (provider() && dirty) void syncNow();
    },
    getStatus,
  };
}
