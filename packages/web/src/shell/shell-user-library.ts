// User library shell — Phase 0d batch 109.
//
// Bundles the IndexedDB-backed user-imported scores cluster:
//   • _userDb (IndexedDB handle, lazy-opened)
//   • _userSongStore (promote stored/fetched records into SONGS)
//   • _onlineLibrary (musetrainer GitHub catalog with cache)
//   • ONLINE_LIBRARY mutable seed array
//   • unzipMxlToXmlText helper (JSZip-backed)
//   • parseMusicXmlMetadata / autoSectionDefs aliases (@piano/core)
//   • USER_DB_STORE / buildSectionsFromDefs aliases
//
// Returns the public surface needed by ShellAddSong + ShellOsmd +
// DevModeWireup. Mutability is preserved through getter+setter for
// ONLINE_LIBRARY.

import { loadJSZip } from './vendor-lazy';
import * as PianoCore from '@piano/core';
import * as UserSongsMxl from '../library/user-songs-mxl';
import * as UserSongsStore from '../library/user-songs-store';
import { createBundledLibrary, LIBRARY_BASE } from '../library/bundled-library';

export interface ShellUserLibraryDeps {
  /** Built-in SONGS registry — user imports merge in by id. */
  songs: any;
  /** practice + savePracticeProgress are forward-declared in the shell —
   *  getter / thunk so the cluster builds before the practice cluster. */
  getPractice: () => any;
  savePracticeProgress: () => void;
  /** The library changed on this device — cloud sync picks it up. */
  onLibraryChanged?: () => void;
}

export interface ShellUserLibrary {
  // IndexedDB low-level
  USER_DB_STORE: string;
  openUserDb: () => Promise<any>;
  userDbAll: () => Promise<any[]>;
  userDbPut: (record: any) => Promise<unknown>;
  // MusicXML helpers
  unzipMxlToXmlText: (blob: Blob) => Promise<string>;
  parseMusicXmlMetadata: any;
  autoSectionDefs: any;
  buildSectionsFromDefs: any;
  // User-songs store (the {addFromBlob, addFromUrl, rename, remove,
  // register, loadAll} bundle ShellAddSong consumes).
  userSongStore: ReturnType<typeof UserSongsStore.createUserSongsStore>;
  // Forward-compat short forwarders (DevModeWireup needs them).
  loadUserSongs: () => Promise<number>;
  removeUserSong: (id: string) => Promise<unknown>;
  // Online library — mutable seed.
  fetchLibrary: (force?: boolean) => Promise<any>;
  /** Text of one bundled library score (unzipped when it is an .mxl). */
  fetchBundledScore: (file: string) => Promise<string>;
  /** sha256 as hex, or undefined where SubtleCrypto is unavailable. */
  sha256Hex: ((text: string) => Promise<string>) | undefined;
  getOnlineLibrary: () => any[];
  setOnlineLibrary: (entries: any[]) => void;
}

export function createShellUserLibrary(deps: ShellUserLibraryDeps): ShellUserLibrary {
  const USER_DB_STORE = PianoCore.USER_DB_STORE;

  const _userDb = UserSongsMxl.createUserDb({
    openUserDb: () => PianoCore.openUserDb(),
    userDbAll: PianoCore.userDbAll,
    userDbPut: PianoCore.userDbPut,
    userDbDelete: PianoCore.userDbDelete,
  });

  const parseMusicXmlMetadata = PianoCore.parseMusicXmlMetadata;
  const autoSectionDefs = PianoCore.autoSectionDefs;
  const buildSectionsFromDefs = PianoCore.buildSectionsFromDefs;

  async function unzipMxlToXmlText(blob: Blob): Promise<string> {
    // JSZip is code-split: fetched the first time an .mxl is actually unzipped.
    return UserSongsMxl.unzipMxlToXmlText(blob, { jszip: await loadJSZip() });
  }

  // ── Self-owned bundled library (our own PD transcriptions in
  //    public/assets/library/; no third-party dependency — see bundled-library.ts). ──
  const _bundledLibrary = createBundledLibrary({
    fetch: (...args: Parameters<typeof fetch>) => fetch(...args),
  });

  // Content hash for song identity (see user-songs-store.ts header). SubtleCrypto
  // needs a secure context; without one, ids stay per-device and do not sync.
  const subtle = globalThis.crypto?.subtle;
  const sha256Hex = subtle
    ? async (text: string): Promise<string> => {
        const digest = await subtle.digest('SHA-256', new TextEncoder().encode(text));
        let hex = '';
        for (const b of new Uint8Array(digest)) hex += b.toString(16).padStart(2, '0');
        return hex;
      }
    : undefined;

  const bundledTextCache = new Map<string, Promise<string>>();
  function fetchBundledScore(file: string): Promise<string> {
    if (!PianoCore.isBundledFileName(file)) return Promise.reject(new Error('bad file name'));
    let pending = bundledTextCache.get(file);
    if (!pending) {
      pending = (async () => {
        const res = await fetch(LIBRARY_BASE + file);
        if (!res.ok) throw new Error('bundled score ' + res.status);
        const blob = await res.blob();
        const head = await blob.slice(0, 2).text();
        const text = head === 'PK' ? await unzipMxlToXmlText(blob) : await blob.text();
        return UserSongsStore.normalizeScoreText(text);
      })();
      bundledTextCache.set(file, pending);
      // Only held while a migration or a sync pass is comparing scores.
      void pending
        .catch(() => undefined)
        .then(() => setTimeout(() => bundledTextCache.delete(file), 30_000));
    }
    return pending;
  }

  /** Which bundled score has exactly this content. Title matches are tried
   *  first (the usual case costs one fetch); a renamed song falls through to
   *  the rest of the catalog. One-time work, for records from before song ids
   *  were derived from content. Throws when the catalog is unreachable. */
  async function findBundledFile(rec: { title: string }, xmlText: string): Promise<string | null> {
    const entries = await _bundledLibrary.fetchEntries();
    const titled = (e: (typeof entries)[number]): boolean =>
      [e.label, e.labelJp, e.title, e.titleJp].includes(rec.title);
    const ordered = [...entries.filter(titled), ...entries.filter((e) => !titled(e))];
    for (const e of ordered) {
      if (e.url !== LIBRARY_BASE + e.filename) continue;
      if ((await fetchBundledScore(e.filename)) === xmlText) return e.filename;
    }
    return null;
  }

  // Promote stored-or-just-fetched records into the SONGS registry.
  const USER_SONG_URL_TIMEOUT_MS = 30000;
  const USER_SONG_MAX_BYTES = 20 * 1024 * 1024; // 20 MB
  const userSongStore = UserSongsStore.createUserSongsStore({
    userDb: _userDb,
    userDbStoreName: USER_DB_STORE,
    unzipMxlToXmlText: unzipMxlToXmlText as any,
    fns: { parseMusicXmlMetadata, autoSectionDefs },
    songs: deps.songs,
    getPractice: deps.getPractice,
    savePracticeProgress: deps.savePracticeProgress,
    urlTimeoutMs: USER_SONG_URL_TIMEOUT_MS,
    maxBytes: USER_SONG_MAX_BYTES,
    fetch: (...args: Parameters<typeof fetch>) => fetch(...args),
    AbortController,
    setTimeout: (fn: () => void, ms: number) => setTimeout(fn, ms),
    clearTimeout: (id: ReturnType<typeof setTimeout>) => clearTimeout(id),
    url: URL,
    now: () => Date.now(),
    random: () => Math.random(),
    sha256Hex,
    findBundledFile,
    onChanged: () => deps.onLibraryChanged?.(),
  } as any);

  let ONLINE_LIBRARY: any[] = [];

  return {
    USER_DB_STORE,
    openUserDb: () => _userDb.open(),
    userDbAll: () => _userDb.all(),
    userDbPut: (record: any) => _userDb.put(record),
    unzipMxlToXmlText,
    parseMusicXmlMetadata,
    autoSectionDefs,
    buildSectionsFromDefs,
    userSongStore,
    loadUserSongs: () => userSongStore.loadAll(),
    removeUserSong: (id: string) => userSongStore.remove(id),
    fetchLibrary: (force?: boolean) => _bundledLibrary.fetchEntries(force),
    fetchBundledScore,
    sha256Hex,
    getOnlineLibrary: () => ONLINE_LIBRARY,
    setOnlineLibrary: (entries: any[]) => {
      ONLINE_LIBRARY = entries;
    },
  };
}
