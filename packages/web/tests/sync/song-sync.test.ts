// Song sync, end to end: real store + real library sync + real sync engine on
// each "device", sharing one in-memory cloud folder. These are the scenarios the
// feature exists for — a song added on one device is there on the other, under
// the same id, so its progress joins.

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { defaultPracticeProgress, defaultSongProgress, type PracticeProgress } from '@piano/core';
import {
  SYNC_DEBOUNCE_MS,
  createCloudSync,
  type CloudDoc,
  type CloudProvider,
} from '../../src/sync/cloud-sync';
import {
  BLOB_GC_MIN_AGE_MS,
  LIBRARY_INDEX_NAME,
  createLibrarySync,
  type RemoteFileInfo,
} from '../../src/sync/library-sync';
import {
  createUserSongsStore,
  type SongRegEntry,
  type UserSongRecord,
  type UserSongsStoreDeps,
} from '../../src/library/user-songs-store';
import type { PrefsShape } from '../../src/shell/prefs-storage';

const PLAIN = 'application/vnd.recordare.musicxml+xml';
const BUNDLE: Record<string, string> = {
  'ode.musicxml': '<score-partwise><!-- ode --></score-partwise>',
  'minuet.musicxml': '<score-partwise><!-- minuet --></score-partwise>',
};
const UPLOAD = '<score-partwise><!-- my own piece --></score-partwise>';

async function sha256Hex(text: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('');
}

class FakeCloud {
  doc: unknown = null;
  files = new Map<string, { text: string; modifiedAt: number }>();
  time = 1_000_000;
  lists = 0;
  docReads = 0;
  fileReads: string[] = [];
  fileWrites: string[] = [];

  provider(): CloudProvider {
    return {
      id: 'google',
      connect: vi.fn(async () => undefined),
      disconnect: vi.fn(async () => undefined),
      read: async () => {
        this.docReads++;
        return this.doc === null ? null : JSON.parse(JSON.stringify(this.doc));
      },
      write: async (doc: CloudDoc) => {
        this.doc = JSON.parse(JSON.stringify(doc));
      },
      deleteRemote: async () => {
        this.doc = null;
        this.files.clear();
      },
      files: {
        list: async (): Promise<RemoteFileInfo[]> => {
          this.lists++;
          const out: RemoteFileInfo[] = [
            { name: 'piano-visualizer-sync.json', rev: JSON.stringify(this.doc), modifiedAt: 0 },
          ];
          for (const [name, f] of this.files) {
            out.push({ name, rev: f.text.length + ':' + f.modifiedAt, modifiedAt: f.modifiedAt });
          }
          return out;
        },
        read: async (name) => {
          this.fileReads.push(name);
          return this.files.get(name)?.text ?? null;
        },
        write: async (name, text) => {
          this.fileWrites.push(name);
          this.files.set(name, { text, modifiedAt: this.time });
        },
        remove: async (name) => {
          this.files.delete(name);
        },
      },
    };
  }

  index(): { songs: Record<string, { title: string; origin: { kind: string } }> } {
    return JSON.parse(this.files.get(LIBRARY_INDEX_NAME)?.text ?? '{"songs":{}}');
  }
}

function makeDevice(cloud: FakeCloud, deviceId: string, seed: UserSongRecord[] = []) {
  const db = new Map<string, UserSongRecord>(seed.map((r) => [r.id, r]));
  const songs: Record<string, SongRegEntry> = {};
  const disk = new Map<string, string>();
  const live = {
    progress: defaultPracticeProgress(),
    prefs: {} as PrefsShape,
    busy: false,
    currentSongId: null as string | null,
    bundle: { ...BUNDLE } as Record<string, string>,
    applied: 0,
  };
  let sync: ReturnType<typeof createCloudSync> | null = null;
  const jsonStore = {
    loadJSON<T>(key: string, fallback: T): T {
      const raw = disk.get(key);
      return raw ? (JSON.parse(raw) as T) : fallback;
    },
    saveJSON(key: string, val: unknown): boolean {
      disk.set(key, JSON.stringify(val));
      sync?.noteSaved(key);
      return true;
    },
  };
  const fetchBundled = async (file: string): Promise<string> => {
    const text = live.bundle[file];
    if (text === undefined) throw new Error('not bundled');
    return text;
  };
  let seq = 0;
  const store = createUserSongsStore({
    userDb: {
      // Just enough of IndexedDB for rename(): one get by id.
      open: async () => ({
        transaction: () => ({
          objectStore: () => ({
            get: (id: string) => {
              const row = db.get(id);
              const req = { result: row && { ...row }, onsuccess: () => undefined };
              queueMicrotask(() => req.onsuccess());
              return req;
            },
          }),
        }),
      }),
      all: async () => Array.from(db.values()).map((r) => ({ ...r })),
      put: async (r: UserSongRecord) => void db.set(r.id, { ...r }),
      delete: async (id: string) => void db.delete(id),
    } as unknown as UserSongsStoreDeps['userDb'],
    userDbStoreName: 'userSongs',
    unzipMxlToXmlText: async () => {
      throw new Error('no zips in this test');
    },
    fns: {
      parseMusicXmlMetadata: () => ({ title: 'Parsed', composer: '', measureCount: 8 }),
      autoSectionDefs: () => [{ id: 'A1', startMeasure: 0 }],
    },
    songs,
    getPractice: () => ({ progress: live.progress, enabled: live.busy }),
    savePracticeProgress: () => void jsonStore.saveJSON('pianoViz_practice_v1', live.progress),
    urlTimeoutMs: 1000,
    maxBytes: 1e7,
    fetch: (async (url: string) => {
      const text = live.bundle[String(url).replace('assets/library/', '')];
      return {
        ok: text !== undefined,
        status: text === undefined ? 404 : 200,
        headers: { get: () => null },
        blob: async () => new Blob([text ?? ''], { type: PLAIN }),
      };
    }) as unknown as typeof fetch,
    AbortController,
    setTimeout: (fn, ms) => setTimeout(fn, ms),
    clearTimeout: (id) => clearTimeout(id as ReturnType<typeof setTimeout>),
    url: { createObjectURL: () => 'blob:x' + ++seq, revokeObjectURL: () => undefined },
    now: () => cloud.time,
    random: () => 0.123456 + seq++ / 1000,
    sha256Hex,
    findBundledFile: async (_rec, xml) =>
      Object.keys(live.bundle).find((f) => live.bundle[f] === xml) ?? null,
    onChanged: () => sync?.noteLibraryChanged(),
  });
  sync = createCloudSync({
    store: jsonStore,
    providers: { google: cloud.provider() },
    getProgress: () => live.progress,
    applyProgress: (m) => {
      live.progress = m;
      jsonStore.saveJSON('pianoViz_practice_v1', m);
    },
    getPrefs: () => live.prefs,
    applyPrefs: () => undefined,
    isBusy: () => live.busy,
    library: createLibrarySync({
      store,
      fetchBundled,
      sha256Hex,
      isBusy: () => live.busy,
      getCurrentSongId: () => live.currentSongId,
      onApplied: () => void live.applied++,
      now: () => cloud.time,
    }),
    pollIntervalMs: 60_000,
    now: () => cloud.time,
    randomId: () => deviceId,
  });
  return { sync, store, db, songs, live, disk };
}

function legacyRecord(id: string, text: string, source: string, title = 'Ode'): UserSongRecord {
  return {
    id,
    title,
    composer: '',
    mxlBlob: new Blob([text], { type: PLAIN }),
    xmlText: text,
    mimeType: PLAIN,
    sectionDefs: [{ id: 'A1', startMeasure: 0 }],
    addedAt: 500,
    source,
  };
}

function starsOn(p: PracticeProgress, songId: string, section: string, stars: number): void {
  const song = (p.songs[songId] ??= defaultSongProgress());
  song.sections[section] = { stars, bestPct: stars * 30 };
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.spyOn(console, 'warn').mockImplementation(() => undefined);
  vi.spyOn(console, 'log').mockImplementation(() => undefined);
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('a song added on one device', () => {
  it('appears on the other from its own bundle, with nothing uploaded', async () => {
    const cloud = new FakeCloud();
    const a = makeDevice(cloud, 'a');
    const b = makeDevice(cloud, 'b');
    await a.sync.connect('google');
    await b.sync.connect('google');

    const rec = await a.store.addFromUrl('assets/library/ode.musicxml', {
      source: 'library',
      libraryFile: 'ode.musicxml',
      titleOverride: 'Ode to Joy',
    });
    expect(rec.id).toBe('lib_ode');
    // Autosave: no button, just the debounce.
    await vi.advanceTimersByTimeAsync(SYNC_DEBOUNCE_MS);
    expect(cloud.index().songs.lib_ode.origin.kind).toBe('bundled');
    expect([...cloud.files.keys()]).toEqual([LIBRARY_INDEX_NAME]);

    await b.sync.syncNow();
    expect(b.songs.lib_ode?._userTitle).toBe('Ode to Joy');
    expect(b.db.get('lib_ode')?.xmlText).toBe(BUNDLE['ode.musicxml']);
    expect(b.live.applied).toBe(1);
  });

  it('carries a score the player supplied, once, and verifies it on arrival', async () => {
    const cloud = new FakeCloud();
    const a = makeDevice(cloud, 'a');
    const b = makeDevice(cloud, 'b');
    await a.sync.connect('google');
    await b.sync.connect('google');

    const rec = await a.store.addFromBlob(new Blob([UPLOAD], { type: PLAIN }), {
      filename: 'mine.musicxml',
    });
    const sha = await sha256Hex(UPLOAD);
    expect(rec.id).toBe('usr_' + sha.slice(0, 16));
    await a.sync.syncNow();
    const blobName = 'score-' + sha + '.musicxml';
    expect(cloud.files.get(blobName)?.text).toBe(UPLOAD);

    await b.sync.syncNow();
    expect(b.db.get(rec.id)?.xmlText).toBe(UPLOAD);
    expect(b.songs[rec.id]).toBeDefined();

    // Content-addressed: nobody uploads it a second time.
    await a.sync.syncNow();
    await b.sync.syncNow();
    expect(cloud.fileWrites.filter((n) => n === blobName)).toHaveLength(1);
  });

  it('refuses downloaded content that does not match its name', async () => {
    const cloud = new FakeCloud();
    const a = makeDevice(cloud, 'a');
    const b = makeDevice(cloud, 'b');
    await a.sync.connect('google');
    await b.sync.connect('google');
    const rec = await a.store.addFromBlob(new Blob([UPLOAD], { type: PLAIN }));
    await a.sync.syncNow();
    const blobName = 'score-' + (await sha256Hex(UPLOAD)) + '.musicxml';
    cloud.files.set(blobName, { text: '<score-partwise>tampered</score-partwise>', modifiedAt: 1 });

    await b.sync.syncNow();
    expect(b.db.has(rec.id)).toBe(false);
    // Still listed, so it is picked up once the content is right again.
    expect(cloud.index().songs[rec.id]).toBeDefined();
  });

  it('waits for a score that is not uploaded yet, then picks it up', async () => {
    const cloud = new FakeCloud();
    const a = makeDevice(cloud, 'a');
    const b = makeDevice(cloud, 'b');
    await a.sync.connect('google');
    await b.sync.connect('google');
    const rec = await a.store.addFromBlob(new Blob([UPLOAD], { type: PLAIN }));
    await a.sync.syncNow();
    const blobName = 'score-' + (await sha256Hex(UPLOAD)) + '.musicxml';
    cloud.files.delete(blobName);

    await b.sync.syncNow();
    expect(b.db.has(rec.id)).toBe(false);
    // The device that has the content puts it back; the other then gets it.
    await a.sync.syncNow();
    expect(cloud.files.has(blobName)).toBe(true);
    await b.sync.syncNow();
    expect(b.db.get(rec.id)?.xmlText).toBe(UPLOAD);
  });

  it('keeps a song this build does not bundle in the index for the others', async () => {
    const cloud = new FakeCloud();
    const a = makeDevice(cloud, 'a');
    const old = makeDevice(cloud, 'old');
    delete old.live.bundle['ode.musicxml'];
    await a.sync.connect('google');
    await old.sync.connect('google');
    await a.store.addFromUrl('assets/library/ode.musicxml', { libraryFile: 'ode.musicxml' });
    await a.sync.syncNow();
    await old.sync.syncNow();
    expect(old.db.has('lib_ode')).toBe(false);
    expect(cloud.index().songs.lib_ode).toBeDefined();
  });
});

describe('one identity per song', () => {
  it('gives the same score the same id on both devices, so progress joins', async () => {
    const cloud = new FakeCloud();
    const a = makeDevice(cloud, 'a');
    const b = makeDevice(cloud, 'b');
    await a.sync.connect('google');
    await b.sync.connect('google');
    // Added independently, before either has seen the other.
    const ra = await a.store.addFromUrl('assets/library/ode.musicxml', {
      libraryFile: 'ode.musicxml',
    });
    const rb = await b.store.addFromUrl('assets/library/ode.musicxml', {
      libraryFile: 'ode.musicxml',
    });
    expect(ra.id).toBe(rb.id);
    starsOn(a.live.progress, ra.id, 'A1', 3);
    starsOn(b.live.progress, rb.id, 'B', 2);

    await a.sync.syncNow();
    await b.sync.syncNow();
    await a.sync.syncNow();
    for (const d of [a, b]) {
      expect(Object.keys(d.songs)).toEqual(['lib_ode']);
      expect(d.live.progress.songs.lib_ode.sections.A1.stars).toBe(3);
      expect(d.live.progress.songs.lib_ode.sections.B.stars).toBe(2);
    }
  });

  it('opens the existing song instead of adding a twin', async () => {
    const cloud = new FakeCloud();
    const a = makeDevice(cloud, 'a');
    const first = await a.store.addFromBlob(new Blob([UPLOAD], { type: PLAIN }));
    const again = await a.store.addFromBlob(new Blob(['﻿' + UPLOAD], { type: PLAIN }));
    expect(again.id).toBe(first.id);
    expect(a.db.size).toBe(1);
  });

  it('gives a re-added song a new generation, because a deleted id is retired', async () => {
    const cloud = new FakeCloud();
    const a = makeDevice(cloud, 'a');
    await a.store.addFromUrl('assets/library/ode.musicxml', { libraryFile: 'ode.musicxml' });
    await a.store.remove('lib_ode');
    const again = await a.store.addFromUrl('assets/library/ode.musicxml', {
      libraryFile: 'ode.musicxml',
    });
    expect(again.id).toBe('lib_ode~2');
  });
});

describe('records from before content-derived ids', () => {
  it('moves a library song and its progress to the canonical id, once', async () => {
    const cloud = new FakeCloud();
    const a = makeDevice(cloud, 'a', [
      legacyRecord('usr_m4x2k1_ab3de', BUNDLE['ode.musicxml'], 'library'),
    ]);
    starsOn(a.live.progress, 'usr_m4x2k1_ab3de', 'A1', 2);
    a.live.progress.lastSongId = 'usr_m4x2k1_ab3de';

    expect(await a.store.loadAll()).toBe(1);
    expect([...a.db.keys()]).toEqual(['lib_ode']);
    expect(a.db.get('lib_ode')?.libraryFile).toBe('ode.musicxml');
    expect(Object.keys(a.songs)).toEqual(['lib_ode']);
    expect(a.live.progress.songs.lib_ode.sections.A1.stars).toBe(2);
    expect(a.live.progress.songs.usr_m4x2k1_ab3de).toBeUndefined();
    expect(a.live.progress.deletedSongs?.usr_m4x2k1_ab3de).toBeGreaterThan(0);
    expect(a.live.progress.lastSongId).toBe('lib_ode');

    // Idempotent: a second start changes nothing.
    const before = JSON.stringify(a.live.progress);
    await a.store.loadAll();
    expect(JSON.stringify(a.live.progress)).toBe(before);
  });

  it('unites two devices that each added the same song under their own id', async () => {
    const cloud = new FakeCloud();
    const a = makeDevice(cloud, 'a', [
      legacyRecord('usr_aaaaaa_aaaaa', BUNDLE['ode.musicxml'], 'library'),
    ]);
    const b = makeDevice(cloud, 'b', [
      legacyRecord('usr_bbbbbb_bbbbb', BUNDLE['ode.musicxml'], 'library', 'よろこびの歌'),
    ]);
    starsOn(a.live.progress, 'usr_aaaaaa_aaaaa', 'A1', 3);
    starsOn(b.live.progress, 'usr_bbbbbb_bbbbb', 'B', 1);
    await a.store.loadAll();
    await b.store.loadAll();
    await a.sync.connect('google');
    await b.sync.connect('google');
    await a.sync.syncNow();

    for (const d of [a, b]) {
      expect(Object.keys(d.songs)).toEqual(['lib_ode']);
      expect(Object.keys(d.live.progress.songs)).toEqual(['lib_ode']);
      expect(d.live.progress.songs.lib_ode.sections.A1.stars).toBe(3);
      expect(d.live.progress.songs.lib_ode.sections.B.stars).toBe(1);
    }
  });

  it('files an uploaded score under its content hash', async () => {
    const cloud = new FakeCloud();
    const a = makeDevice(cloud, 'a', [legacyRecord('usr_cccccc_ccccc', UPLOAD, 'upload')]);
    await a.store.loadAll();
    const id = 'usr_' + (await sha256Hex(UPLOAD)).slice(0, 16);
    expect([...a.db.keys()]).toEqual([id]);
    expect(a.db.get(id)?.sha).toBe(await sha256Hex(UPLOAD));
  });

  it('finishes a move that was interrupted after the new record was written', async () => {
    const cloud = new FakeCloud();
    const done = legacyRecord('lib_ode', BUNDLE['ode.musicxml'], 'library');
    done.libraryFile = 'ode.musicxml';
    const a = makeDevice(cloud, 'a', [
      legacyRecord('usr_m4x2k1_ab3de', BUNDLE['ode.musicxml'], 'library'),
      done,
    ]);
    starsOn(a.live.progress, 'usr_m4x2k1_ab3de', 'A1', 1);
    await a.store.loadAll();
    expect([...a.db.keys()]).toEqual(['lib_ode']);
    expect(a.live.progress.songs.lib_ode.sections.A1.stars).toBe(1);
  });

  it('leaves a record alone while a section is running', async () => {
    const cloud = new FakeCloud();
    const a = makeDevice(cloud, 'a', [
      legacyRecord('usr_m4x2k1_ab3de', BUNDLE['ode.musicxml'], 'library'),
    ]);
    a.live.busy = true;
    await a.store.loadAll();
    expect([...a.db.keys()]).toEqual(['usr_m4x2k1_ab3de']);
  });
});

describe('edits and deletion', () => {
  async function pair() {
    const cloud = new FakeCloud();
    const a = makeDevice(cloud, 'a');
    const b = makeDevice(cloud, 'b');
    await a.sync.connect('google');
    await b.sync.connect('google');
    await a.store.addFromUrl('assets/library/ode.musicxml', { libraryFile: 'ode.musicxml' });
    await a.sync.syncNow();
    await b.sync.syncNow();
    return { cloud, a, b };
  }

  it('carries a rename, and the later one wins on both', async () => {
    const { cloud, a, b } = await pair();
    cloud.time += 1000;
    await a.store.applyFromSync(
      { ...(await entry(a, 'lib_ode')), title: 'From A', updatedAt: cloud.time },
      null
    );
    cloud.time += 1000;
    await b.store.applyFromSync(
      { ...(await entry(b, 'lib_ode')), title: 'From B', updatedAt: cloud.time },
      null
    );
    await a.sync.syncNow();
    await b.sync.syncNow();
    await a.sync.syncNow();
    expect(a.songs.lib_ode._userTitle).toBe('From B');
    expect(b.songs.lib_ode._userTitle).toBe('From B');
    expect(cloud.index().songs.lib_ode.title).toBe('From B');
  });

  it('a rename wins over one stamped by a device whose clock runs ahead', async () => {
    const { cloud, a, b } = await pair();
    await a.store.applyFromSync(
      {
        ...(await entry(a, 'lib_ode')),
        title: 'From the fast clock',
        updatedAt: cloud.time + 9_000_000,
      },
      null
    );
    await a.sync.syncNow();
    await b.sync.syncNow();
    expect(b.songs.lib_ode._userTitle).toBe('From the fast clock');
    await b.store.rename('lib_ode', 'Mine', '');
    await b.sync.syncNow();
    await a.sync.syncNow();
    expect(b.songs.lib_ode._userTitle).toBe('Mine');
    expect(a.songs.lib_ode._userTitle).toBe('Mine');
  });

  it('removes a deleted song from the other device, and its uploaded score later', async () => {
    const cloud = new FakeCloud();
    const a = makeDevice(cloud, 'a');
    const b = makeDevice(cloud, 'b');
    await a.sync.connect('google');
    await b.sync.connect('google');
    const rec = await a.store.addFromBlob(new Blob([UPLOAD], { type: PLAIN }));
    await a.sync.syncNow();
    await b.sync.syncNow();
    const blobName = 'score-' + (await sha256Hex(UPLOAD)) + '.musicxml';

    await a.store.remove(rec.id);
    await a.sync.syncNow();
    await b.sync.syncNow();
    expect(b.db.has(rec.id)).toBe(false);
    expect(b.songs[rec.id]).toBeUndefined();
    expect(cloud.index().songs[rec.id]).toBeUndefined();
    // Not yet: an unreferenced blob this young could be mid-upload elsewhere.
    expect(cloud.files.has(blobName)).toBe(true);
    cloud.time += BLOB_GC_MIN_AGE_MS + 1;
    await a.sync.syncNow();
    expect(cloud.files.has(blobName)).toBe(false);
  });

  it('does not pull a song out from under the player who has it open', async () => {
    const { a, b } = await pair();
    b.live.currentSongId = 'lib_ode';
    await a.store.remove('lib_ode');
    await a.sync.syncNow();
    await b.sync.syncNow();
    expect(b.db.has('lib_ode')).toBe(true);
    b.live.currentSongId = null;
    await b.sync.syncNow();
    expect(b.db.has('lib_ode')).toBe(false);
  });

  it('applies nothing to the library during a section', async () => {
    const cloud = new FakeCloud();
    const a = makeDevice(cloud, 'a');
    const b = makeDevice(cloud, 'b');
    await a.sync.connect('google');
    await b.sync.connect('google');
    await a.store.addFromUrl('assets/library/ode.musicxml', { libraryFile: 'ode.musicxml' });
    await a.sync.syncNow();
    b.live.busy = true;
    await b.sync.syncNow();
    expect(b.db.size).toBe(0);
    b.live.busy = false;
    await b.sync.syncNow();
    expect(b.db.has('lib_ode')).toBe(true);
  });
});

describe('staying current without being asked', () => {
  it('polls with one listing request and downloads only when something changed', async () => {
    const cloud = new FakeCloud();
    const a = makeDevice(cloud, 'a');
    const b = makeDevice(cloud, 'b');
    await a.sync.connect('google');
    await b.sync.connect('google');
    // Settle: the cycle after a write records the folder's fingerprint.
    await vi.advanceTimersByTimeAsync(60_000);
    await vi.advanceTimersByTimeAsync(60_000);

    const reads = cloud.docReads;
    const lists = cloud.lists;
    await vi.advanceTimersByTimeAsync(60_000);
    expect(cloud.lists).toBe(lists + 2);
    expect(cloud.docReads).toBe(reads);

    // The other device adds a song; this one has it within a poll, untouched.
    b.sync.onBackground();
    await a.store.addFromUrl('assets/library/minuet.musicxml', { libraryFile: 'minuet.musicxml' });
    await vi.advanceTimersByTimeAsync(SYNC_DEBOUNCE_MS);
    b.sync.onForeground();
    await vi.advanceTimersByTimeAsync(0);
    expect(b.db.has('lib_minuet')).toBe(true);
  });

  it('stops polling in the background and when disconnected', async () => {
    const cloud = new FakeCloud();
    const a = makeDevice(cloud, 'a');
    await a.sync.connect('google');
    await vi.advanceTimersByTimeAsync(120_000);
    a.sync.onBackground();
    await vi.advanceTimersByTimeAsync(0);
    const lists = cloud.lists;
    await vi.advanceTimersByTimeAsync(600_000);
    expect(cloud.lists).toBe(lists);
    a.sync.onForeground();
    await vi.advanceTimersByTimeAsync(0);
    await a.sync.disconnect();
    const after = cloud.lists;
    await vi.advanceTimersByTimeAsync(600_000);
    expect(cloud.lists).toBe(after);
  });

  it('does not poll during a section', async () => {
    const cloud = new FakeCloud();
    const a = makeDevice(cloud, 'a');
    await a.sync.connect('google');
    await vi.advanceTimersByTimeAsync(120_000);
    a.live.busy = true;
    const lists = cloud.lists;
    await vi.advanceTimersByTimeAsync(300_000);
    expect(cloud.lists).toBe(lists);
  });
});

async function entry(d: ReturnType<typeof makeDevice>, id: string) {
  const { entryOfRecord } = await import('../../src/sync/library-sync');
  return entryOfRecord(d.db.get(id)!)!;
}
