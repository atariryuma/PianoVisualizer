import { describe, it, expect } from 'vitest';
import {
  SongLibraryTooNewError,
  bundledSongId,
  contentSongId,
  isBundledFileName,
  isCanonicalSongId,
  mergeSongLibraries,
  parseSongLibraryIndex,
  pickSongId,
  rekeySongProgress,
  sameSongLibrary,
  songBlobName,
  type SongLibraryEntry,
  type SongLibraryIndex,
} from '../src/state/song-library-merge';
import { mergeSongProgress } from '../src/state/progress-merge';
import { defaultSongProgress } from '../src/state/practice-progress';

const SHA = 'a'.repeat(64);

function entry(id: string, over: Partial<SongLibraryEntry> = {}): SongLibraryEntry {
  return {
    id,
    title: 'T',
    composer: 'C',
    addedAt: 1000,
    updatedAt: 1000,
    sectionDefs: [{ id: 'A1', startMeasure: 0 }],
    origin: { kind: 'bundled', file: 'minuet.musicxml' },
    ...over,
  };
}

function index(...entries: SongLibraryEntry[]): SongLibraryIndex {
  return { version: 1, songs: Object.fromEntries(entries.map((e) => [e.id, e])) };
}

/** Small seeded PRNG: a failing property reproduces the same way every run. */
function rng(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function randomIndex(r: () => number): SongLibraryIndex {
  const ids = ['lib_minuet', 'lib_ode', 'usr_0123456789abcdef', 'lib_minuet~2'];
  const out: SongLibraryEntry[] = [];
  for (const id of ids) {
    if (r() < 0.35) continue;
    out.push(
      entry(id, {
        title: 'T' + Math.floor(r() * 3),
        updatedAt: 1000 + Math.floor(r() * 3),
        sectionDefs: [{ id: 'A1', startMeasure: Math.floor(r() * 4) }],
      })
    );
  }
  return index(...out);
}

describe('song ids', () => {
  it('derives the same id for the same bundled file on every device', () => {
    expect(bundledSongId('bach_minuet_g.musicxml')).toBe('lib_bach_minuet_g');
    expect(bundledSongId('Chopin_Nocturne.mxl')).toBe('lib_Chopin_Nocturne');
  });

  it('derives a content id from the score hash, and a blob name from all of it', () => {
    expect(contentSongId(SHA)).toBe('usr_' + 'a'.repeat(16));
    expect(songBlobName(SHA)).toBe('score-' + SHA + '.musicxml');
  });

  it('tells canonical ids from the legacy per-device random ones', () => {
    expect(isCanonicalSongId('lib_bach_minuet_g')).toBe(true);
    expect(isCanonicalSongId('usr_0123456789abcdef')).toBe(true);
    expect(isCanonicalSongId('lib_bach_minuet_g~2')).toBe(true);
    expect(isCanonicalSongId('usr_m4x2k1_ab3de')).toBe(false);
    expect(isCanonicalSongId('fur_elise')).toBe(false);
    expect(isCanonicalSongId('__proto__')).toBe(false);
  });

  it('refuses a bundled file name that could leave the library directory', () => {
    expect(isBundledFileName('ode.musicxml')).toBe(true);
    expect(isBundledFileName('../secret.xml')).toBe(false);
    expect(isBundledFileName('a/b.xml')).toBe(false);
    expect(isBundledFileName('https://evil.example/x.xml')).toBe(false);
    expect(isBundledFileName('ode.json')).toBe(false);
  });

  it('never reuses a deleted id: a re-add takes the next generation', () => {
    const retired = new Set(['lib_ode', 'lib_ode~2']);
    expect(pickSongId('lib_ode', () => false)).toBe('lib_ode');
    expect(pickSongId('lib_ode', (id) => retired.has(id))).toBe('lib_ode~3');
  });
});

describe('parseSongLibraryIndex', () => {
  it('drops malformed entries one by one and keeps the rest', () => {
    const parsed = parseSongLibraryIndex({
      version: 1,
      songs: {
        lib_ode: entry('lib_ode'),
        usr_m4x2k1_ab3de: entry('usr_m4x2k1_ab3de'),
        lib_bad: { ...entry('lib_bad'), origin: { kind: 'bundled', file: '../x.xml' } },
        lib_blob: { ...entry('lib_blob'), origin: { kind: 'blob', sha: 'nope' } },
        lib_null: null,
      },
    });
    expect(Object.keys(parsed.songs)).toEqual(['lib_ode']);
  });

  it('is not fooled by prototype keys', () => {
    const raw = JSON.parse('{"version":1,"songs":{"__proto__":{"title":"x"},"constructor":{}}}');
    expect(Object.keys(parseSongLibraryIndex(raw).songs)).toEqual([]);
    expect(({} as { title?: string }).title).toBeUndefined();
  });

  it('refuses an index from a newer build instead of rewriting it', () => {
    expect(() => parseSongLibraryIndex({ version: 99, songs: {} })).toThrow(SongLibraryTooNewError);
  });

  it('treats garbage as empty', () => {
    expect(parseSongLibraryIndex(null).songs).toEqual({});
    expect(parseSongLibraryIndex('x').songs).toEqual({});
  });
});

describe('mergeSongLibraries', () => {
  it('unions songs added on different devices', () => {
    const merged = mergeSongLibraries(index(entry('lib_ode')), index(entry('lib_minuet')), null);
    expect(Object.keys(merged.songs)).toEqual(['lib_minuet', 'lib_ode']);
  });

  it('lets the later edit of a title or the section marks win', () => {
    const older = entry('lib_ode', { title: 'Old', updatedAt: 1000 });
    const newer = entry('lib_ode', { title: 'New', updatedAt: 2000 });
    expect(mergeSongLibraries(index(older), index(newer), null).songs.lib_ode.title).toBe('New');
    expect(mergeSongLibraries(index(newer), index(older), null).songs.lib_ode.title).toBe('New');
  });

  it('drops a deleted song whichever side still lists it', () => {
    const merged = mergeSongLibraries(index(entry('lib_ode')), index(entry('lib_ode')), {
      lib_ode: 5,
    });
    expect(merged.songs.lib_ode).toBeUndefined();
  });

  it('is a join: commutative, associative and idempotent', () => {
    const r = rng(20261205);
    for (let i = 0; i < 300; i++) {
      const a = randomIndex(r);
      const b = randomIndex(r);
      const c = randomIndex(r);
      const deleted = r() < 0.3 ? { lib_ode: 1 } : null;
      const ab = mergeSongLibraries(a, b, deleted);
      expect(sameSongLibrary(ab, mergeSongLibraries(b, a, deleted))).toBe(true);
      expect(sameSongLibrary(ab, mergeSongLibraries(ab, b, deleted))).toBe(true);
      expect(
        sameSongLibrary(
          mergeSongLibraries(ab, c, deleted),
          mergeSongLibraries(a, mergeSongLibraries(b, c, deleted), deleted)
        )
      ).toBe(true);
    }
  });

  it('does not mutate its inputs', () => {
    const a = index(entry('lib_ode'));
    const before = JSON.stringify(a);
    mergeSongLibraries(a, index(entry('lib_ode', { title: 'X', updatedAt: 9000 })), null);
    expect(JSON.stringify(a)).toBe(before);
  });
});

describe('rekeySongProgress', () => {
  const merge = (a: unknown, b: unknown): unknown =>
    mergeSongProgress(a as never, b as never) as unknown;

  it('moves progress to the canonical id and retires the old one', () => {
    const song = defaultSongProgress();
    song.sections.A1.stars = 2;
    const before = { songs: { usr_old_abcde: song }, lastSongId: 'usr_old_abcde' };
    const after = rekeySongProgress(before, 'usr_old_abcde', 'lib_ode', 77, merge);
    expect(after.songs.usr_old_abcde).toBeUndefined();
    expect((after.songs.lib_ode as typeof song).sections.A1.stars).toBe(2);
    expect(after.deletedSongs).toEqual({ usr_old_abcde: 77 });
    expect(after.lastSongId).toBe('lib_ode');
    expect(before.songs.usr_old_abcde).toBe(song);
  });

  it('joins with progress already filed under the canonical id', () => {
    const mine = defaultSongProgress();
    mine.sections.A1.stars = 1;
    mine.sections.B.stars = 3;
    const theirs = defaultSongProgress();
    theirs.sections.A1.stars = 3;
    const after = rekeySongProgress(
      { songs: { usr_old_abcde: mine, lib_ode: theirs } },
      'usr_old_abcde',
      'lib_ode',
      1,
      merge
    );
    const merged = after.songs.lib_ode as typeof mine;
    expect(merged.sections.A1.stars).toBe(3);
    expect(merged.sections.B.stars).toBe(3);
  });

  it('still retires the old id when there was no progress to move', () => {
    const after = rekeySongProgress({ songs: {} }, 'usr_old_abcde', 'lib_ode', 5, merge);
    expect(after.songs).toEqual({});
    expect(after.deletedSongs).toEqual({ usr_old_abcde: 5 });
  });
});
