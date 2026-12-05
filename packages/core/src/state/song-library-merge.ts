// Song-library sync — the index of songs a player added, shared between their
// devices. The companion of progress-merge: that one carries what was PLAYED,
// this one carries what there is TO play.
//
// The index holds metadata only. Where the notes come from is the `origin`:
//   - `bundled`: a score every build already ships. Another device materializes
//     it from its own bundle — nothing is uploaded, and it works offline.
//   - `blob`: a score the player supplied. Its text is stored once in the
//     player's cloud under a content-addressed name (the sha), so it is immutable
//     and can be verified after download.
//
// The merge is a join, like progress-merge: commutative, associative,
// idempotent. Per id the entry with the larger (updatedAt, content) wins — a
// total order, so no outcome depends on which device synced first. Deletion is
// decided by the progress tombstones (`deletedSongs`), which are final.
//
// Pure. Inputs are never mutated. Remote input is untrusted parsed JSON.

export const SONG_LIBRARY_VERSION = 1;
/** Bounds on untrusted input; far above anything the app writes. */
export const SONG_LIBRARY_MAX_SONGS = 2000;
const MAX_TEXT = 300;
const MAX_SECTION_DEFS_JSON = 20_000;

/** Bundled file names are used to build a same-origin URL, so nothing that can
 *  leave the library directory may pass. */
const BUNDLED_FILE_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,120}\.(?:musicxml|mxl|xml)$/;
const SHA256_RE = /^[0-9a-f]{64}$/;
/** `lib_<file stem>` or `usr_<16 hex of the content sha>`, with an optional
 *  `~n` generation suffix (a re-add after a deletion; deleted ids are retired). */
const CANONICAL_ID_RE = /^(?:lib_[A-Za-z0-9._-]{1,120}|usr_[0-9a-f]{16})(?:~[1-9][0-9]{0,3})?$/;

export type SongOrigin =
  | { kind: 'bundled'; file: string }
  | { kind: 'blob'; sha: string; bytes: number };

export interface SongLibraryEntry {
  id: string;
  title: string;
  composer: string;
  addedAt: number;
  /** Last-writer-wins clock for title / composer / sectionDefs. */
  updatedAt: number;
  sectionDefs: unknown;
  origin: SongOrigin;
}

export interface SongLibraryIndex {
  version: number;
  songs: Record<string, SongLibraryEntry>;
}

export class SongLibraryTooNewError extends Error {
  override name = 'SongLibraryTooNewError';
}

/** Ids that mean the same song on every device. Only these sync: a legacy
 *  random id names a different song on each device that generated one. */
export function isCanonicalSongId(id: string): boolean {
  return CANONICAL_ID_RE.test(id);
}

export function isBundledFileName(file: string): boolean {
  return BUNDLED_FILE_RE.test(file) && !file.includes('..');
}

/** The id every device derives for a bundled library score. */
export function bundledSongId(file: string): string {
  return 'lib_' + file.replace(/\.(?:musicxml|mxl|xml)$/i, '');
}

/** The id every device derives for a player-supplied score, from its content. */
export function contentSongId(sha256Hex: string): string {
  return 'usr_' + sha256Hex.slice(0, 16);
}

/** Where a blob-origin score lives in the player's cloud. */
export function songBlobName(sha256Hex: string): string {
  return 'score-' + sha256Hex + '.musicxml';
}

/** First id in `base`, `base~2`, `base~3`… that is neither deleted nor taken.
 *  Deterministic, so two devices holding the same tombstones agree. */
export function pickSongId(
  base: string,
  isRetired: (id: string) => boolean,
  isTaken: (id: string) => boolean = () => false
): string {
  if (!isRetired(base) && !isTaken(base)) return base;
  for (let n = 2; n < 10_000; n++) {
    const id = base + '~' + n;
    if (!isRetired(id) && !isTaken(id)) return id;
  }
  return base + '~' + Date.now();
}

function isPlainObject(v: unknown): v is Record<string, unknown> {
  return !!v && typeof v === 'object' && !Array.isArray(v);
}

function finite(v: unknown): number {
  return typeof v === 'number' && Number.isFinite(v) && v > 0 ? v : 0;
}

function text(v: unknown): string {
  return typeof v === 'string' ? v.slice(0, MAX_TEXT) : '';
}

function parseOrigin(raw: unknown): SongOrigin | null {
  if (!isPlainObject(raw)) return null;
  if (raw.kind === 'bundled' && typeof raw.file === 'string' && isBundledFileName(raw.file)) {
    return { kind: 'bundled', file: raw.file };
  }
  if (raw.kind === 'blob' && typeof raw.sha === 'string' && SHA256_RE.test(raw.sha)) {
    return { kind: 'blob', sha: raw.sha, bytes: finite(raw.bytes) };
  }
  return null;
}

function parseEntry(id: string, raw: unknown): SongLibraryEntry | null {
  if (!isCanonicalSongId(id) || !isPlainObject(raw)) return null;
  const origin = parseOrigin(raw.origin);
  if (!origin) return null;
  let sectionDefs: unknown = raw.sectionDefs ?? null;
  try {
    if (JSON.stringify(sectionDefs).length > MAX_SECTION_DEFS_JSON) sectionDefs = null;
  } catch {
    sectionDefs = null;
  }
  const addedAt = finite(raw.addedAt);
  return {
    id,
    title: text(raw.title),
    composer: text(raw.composer),
    addedAt,
    updatedAt: Math.max(finite(raw.updatedAt), addedAt),
    sectionDefs,
    origin,
  };
}

/** Validate an index from storage or the cloud. Malformed entries are dropped
 *  one by one; a document from a newer build throws, so it is never overwritten. */
export function parseSongLibraryIndex(raw: unknown): SongLibraryIndex {
  const out: SongLibraryIndex = {
    version: SONG_LIBRARY_VERSION,
    songs: Object.create(null) as Record<string, SongLibraryEntry>,
  };
  if (!isPlainObject(raw)) return out;
  const version = Number(raw.version);
  if (Number.isFinite(version) && version > SONG_LIBRARY_VERSION) {
    throw new SongLibraryTooNewError('song library v' + version);
  }
  if (!isPlainObject(raw.songs)) return out;
  const ids = Object.keys(raw.songs).sort().slice(0, SONG_LIBRARY_MAX_SONGS);
  for (const id of ids) {
    if (!Object.prototype.hasOwnProperty.call(raw.songs, id)) continue;
    const entry = parseEntry(id, raw.songs[id]);
    if (entry) out.songs[id] = entry;
  }
  return out;
}

/** JSON with sorted keys, so equal data compares equal. */
function canonical(v: unknown): string {
  return JSON.stringify(v, (_k, val: unknown) => {
    if (!isPlainObject(val)) return val;
    const sorted = Object.create(null) as Record<string, unknown>;
    for (const k of Object.keys(val).sort()) sorted[k] = val[k];
    return sorted;
  });
}

function newer(a: SongLibraryEntry, b: SongLibraryEntry): SongLibraryEntry {
  if (a.updatedAt !== b.updatedAt) return a.updatedAt > b.updatedAt ? a : b;
  // Same clock: decide on content, never on argument order.
  return canonical(a) >= canonical(b) ? a : b;
}

/**
 * Join two indexes. `deleted` is the merged progress tombstone map: an id in it
 * is gone for good, whichever side still lists it.
 */
export function mergeSongLibraries(
  aRaw: unknown,
  bRaw: unknown,
  deleted: Record<string, unknown> | null | undefined
): SongLibraryIndex {
  const a = parseSongLibraryIndex(aRaw);
  const b = parseSongLibraryIndex(bRaw);
  const gone = isPlainObject(deleted) ? deleted : {};
  const out: SongLibraryIndex = {
    version: SONG_LIBRARY_VERSION,
    songs: Object.create(null) as Record<string, SongLibraryEntry>,
  };
  const ids = Array.from(new Set([...Object.keys(a.songs), ...Object.keys(b.songs)])).sort();
  for (const id of ids) {
    if (Object.prototype.hasOwnProperty.call(gone, id)) continue;
    const ea = a.songs[id];
    const eb = b.songs[id];
    out.songs[id] = ea && eb ? newer(ea, eb) : (ea ?? eb)!;
  }
  return out;
}

/** Equal content, whatever order the maps were built in. */
export function sameSongLibrary(a: SongLibraryIndex, b: SongLibraryIndex | null): boolean {
  return !!b && canonical(a) === canonical(b);
}

/**
 * Move one song's progress from a device-local id to its canonical id, merging
 * with anything already filed there, and retire the old id so no device brings
 * it back. `mergeSong` is the caller's join (progress-merge owns the rules).
 * Returns a new object; the input is not mutated.
 */
export function rekeySongProgress<
  P extends {
    songs: Record<string, unknown>;
    deletedSongs?: Record<string, number>;
    lastSongId?: string;
  },
>(
  progress: P,
  oldId: string,
  newId: string,
  now: number,
  mergeSong: (a: unknown, b: unknown) => unknown
): P {
  if (oldId === newId) return progress;
  const songs: Record<string, unknown> = { ...progress.songs };
  const moved = Object.prototype.hasOwnProperty.call(songs, oldId) ? songs[oldId] : undefined;
  const existing = Object.prototype.hasOwnProperty.call(songs, newId) ? songs[newId] : undefined;
  delete songs[oldId];
  if (moved !== undefined)
    songs[newId] = existing === undefined ? moved : mergeSong(existing, moved);
  const out: P = {
    ...progress,
    songs,
    deletedSongs: { ...(progress.deletedSongs ?? {}), [oldId]: now },
  };
  if (progress.lastSongId === oldId) out.lastSongId = newId;
  return out;
}
