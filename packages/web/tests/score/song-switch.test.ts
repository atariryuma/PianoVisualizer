// Tests for switching songs while a score is still loading: the real
// score-loader and the real osmd-init together, on a fake OSMD whose loads
// finish when the test says so.
//
// Every song shares one OSMD instance, so the danger is a song reading its
// notes from a sheet that belongs to another one.

import { describe, it, expect, vi, beforeEach } from 'vitest';
import { createOsmdInit } from '../../src/score/osmd-init';
import {
  createScoreLoader,
  type OsmdLikeNote,
  type ScoreLoaderDeps,
  type ScoreLoaderSong,
} from '../../src/score/score-loader';

const flush = (): Promise<void> => new Promise((r) => setTimeout(r, 0));

/** `gate(name)` resolves when `open(name)` is called; unknown names pass. */
function makeGates(names: string[]) {
  const opens = new Map<string, () => void>();
  const gates = new Map(names.map((n) => [n, new Promise<void>((r) => opens.set(n, r))] as const));
  return {
    gate: (n: string) => gates.get(n) ?? Promise.resolve(),
    open: async (n: string) => {
      opens.get(n)!();
      await flush();
    },
  };
}

function setup(held: string[]) {
  const { gate, open } = makeGates(held);
  const sheet: { url: string | null } = { url: null };
  const inst = {
    load: vi.fn(async (url: string) => {
      await gate('sheet ' + url);
      sheet.url = url;
    }),
    render: vi.fn(),
    cursor: null,
    get Sheet() {
      return { SourceMeasures: sheet.url ? [{}] : [], Repetitions: [] };
    },
    EngravingRules: {},
  };
  const songs: Record<'A' | 'B', ScoreLoaderSong> = {
    A: { id: 'A', mxlUrl: null, xmlUrl: 'a.xml' },
    B: { id: 'B', mxlUrl: null, xmlUrl: 'b.xml' },
  };
  let current: ScoreLoaderSong = songs.A;
  let osmd: unknown = null;
  const init = createOsmdInit({
    opensheetmusicdisplay: undefined,
    loadLib: async () => {
      await gate('library');
      return {
        OpenSheetMusicDisplay: function () {
          return inst;
        },
      } as never;
    },
    getCurrentSong: () => current as never,
  });
  const loader = createScoreLoader({
    getCurrentSong: () => current,
    initOsmd: async () => {
      osmd = await init.initOsmd();
    },
    getOsmd: () => osmd as never,
    parseScoreTimingFromXml: () => null,
    buildMeasureTimingFromXml: () => null,
    // The note carries the sheet it was read from.
    extractNotesFromOsmd: () => ({
      notes: [{ midi: 60, hand: sheet.url, timeSec: 0, durSec: 1 } as unknown as OsmdLikeNote],
      measureStartSec: [0],
      measureBpm: [72],
    }),
    fetchPlaybackOrder: async () => [0],
    expandNotesByPlaybackOrder: (n: OsmdLikeNote[]) => n,
    expandedMeasureStartSec: () => [0],
    buildSectionsFromDefs: () => [],
    dumpLoadDiagnostics: () => {},
    remoteLogEnabled: false,
    fetch: (async (url: string) => {
      await gate('text ' + url);
      return { ok: false };
    }) as unknown as typeof fetch,
  } as ScoreLoaderDeps);

  return {
    songs,
    open,
    inst,
    /** What select-song does. */
    select: (id: 'A' | 'B'): Promise<void> => {
      if (current !== songs[id]) {
        current = songs[id];
        if (osmd) {
          sheet.url = null; // osmd.clear()
          osmd = null;
          init.invalidate();
        }
      }
      return loader.loadCurrentScore();
    },
    sheetOf: (id: 'A' | 'B') => songs[id].notes?.[0]?.hand,
    shown: () => sheet.url,
  };
}

beforeEach(() => {
  vi.spyOn(console, 'log').mockImplementation(() => {});
});

describe('switching songs while a score is loading', () => {
  it.each(['library', 'sheet a.xml', 'text a.xml'])(
    'A → B while waiting for the %s: B gets its own notes',
    async (what) => {
      const fx = setup([what]);
      const a = fx.select('A');
      await flush();
      const b = fx.select('B');
      await flush();
      await fx.open(what);
      await Promise.all([a, b]);
      expect(fx.songs.B._loaded).toBe(true);
      expect(fx.sheetOf('B')).toBe('b.xml');
      expect(fx.shown()).toBe('b.xml');
      expect(fx.songs.A._loaded).toBeFalsy();

      // And A still works afterwards.
      await fx.select('A');
      expect(fx.sheetOf('A')).toBe('a.xml');
    }
  );

  it.each(['library', 'sheet a.xml', 'text a.xml', 'sheet b.xml'])(
    'A → B → A while waiting for the %s: A gets its own notes',
    async (what) => {
      const fx = setup([what]);
      const loads = [fx.select('A')];
      await flush();
      loads.push(fx.select('B'));
      await flush();
      loads.push(fx.select('A'));
      await flush();
      await fx.open(what);
      await Promise.all(loads);
      expect(fx.songs.A._loaded).toBe(true);
      expect(fx.sheetOf('A')).toBe('a.xml');
      expect(fx.shown()).toBe('a.xml');
    }
  );

  it('coming back before the first load noticed the switch still loads the song', async () => {
    const fx = setup(['sheet a.xml', 'sheet b.xml']);
    const first = fx.select('A');
    await flush();
    const b = fx.select('B');
    await fx.open('sheet a.xml'); // A sees it is not current and stops; B is loading
    const again = fx.select('A');
    await fx.open('sheet b.xml');
    await Promise.all([first, b, again]);
    expect(fx.sheetOf('A')).toBe('a.xml');
  });

  it('a sheet that finishes late does not slip under a song still reading its own', async () => {
    const fx = setup(['text a.xml', 'sheet b.xml']);
    const loads = [fx.select('A')]; // its sheet is drawn, its text is on the way
    await flush();
    loads.push(fx.select('B'));
    await flush();
    loads.push(fx.select('A'));
    await fx.open('sheet b.xml');
    await fx.open('text a.xml');
    await Promise.all(loads);
    expect(fx.sheetOf('A')).toBe('a.xml');
    expect(fx.shown()).toBe('a.xml');
  });

  it('a song that fails to load does not stop the next one', async () => {
    const fx = setup([]);
    fx.inst.load.mockRejectedValueOnce(new Error('offline'));
    await expect(fx.select('A')).rejects.toThrow('offline');
    const b = fx.select('B');
    await b;
    expect(fx.sheetOf('B')).toBe('b.xml');
  });
});
