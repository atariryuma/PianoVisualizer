// The app open in two tabs, on the real core and one shared storage.
import { describe, it, expect, vi, afterEach } from 'vitest';
import * as PianoCore from '@piano/core';
import { createPracticeProgress } from '../../src/practice/practice-progress';
import { followOtherTabs } from '../../src/practice/other-tab';

const KEY = 'pianoViz_practice_v1';

function browser() {
  const disk = new Map<string, string>();
  const storage = {
    loadJSON: <T>(key: string, fallback: T): T =>
      disk.has(key) ? (JSON.parse(disk.get(key)!) as T) : fallback,
    saveJSON: (key: string, val: unknown) => void disk.set(key, JSON.stringify(val)),
  };
  const tab = () => {
    const practice: { progress: PianoCore.PracticeProgress | null } = { progress: null };
    const pp = createPracticeProgress({ storage, core: PianoCore, practice });
    practice.progress = pp.load();
    const stars = (song: string, n: number) => {
      pp.songProg(song).sections.A1.stars = n;
      pp.save();
    };
    return { pp, practice, stars, starsOf: (song: string) => pp.songProg(song).sections.A1.stars };
  };
  const saved = () => JSON.parse(disk.get(KEY)!) as PianoCore.PracticeProgress;
  return { tab, saved };
}

describe('two tabs', () => {
  it('a save keeps the stars the other tab earned meanwhile', () => {
    const b = browser();
    const one = b.tab();
    const two = b.tab();
    one.stars('fur_elise', 3);
    two.stars('gymnopedie', 2);
    two.stars('gymnopedie', 3);
    expect(b.saved().songs.fur_elise.sections.A1.stars).toBe(3);
    expect(b.saved().songs.gymnopedie.sections.A1.stars).toBe(3);
  });

  it('leaves the records in use alone while saving, and takes the others in on request', () => {
    const b = browser();
    const one = b.tab();
    const two = b.tab();
    const inUse = two.pp.songProg('gymnopedie');
    one.stars('fur_elise', 3);
    two.stars('gymnopedie', 2);
    expect(two.pp.songProg('gymnopedie')).toBe(inUse);
    const progress = two.practice.progress;
    expect(two.pp.adoptOtherTab()).toBe(true);
    expect(two.practice.progress).toBe(progress);
    expect(two.starsOf('fur_elise')).toBe(3);
    expect(two.starsOf('gymnopedie')).toBe(2);
    expect(two.pp.adoptOtherTab()).toBe(false);
  });

  it('a song deleted in one tab stays deleted', () => {
    const b = browser();
    const one = b.tab();
    one.stars('usr_1', 3);
    const two = b.tab();
    delete one.practice.progress!.songs.usr_1;
    (one.practice.progress!.deletedSongs ??= {}).usr_1 = 5;
    one.pp.save();
    two.stars('gymnopedie', 1);
    expect(b.saved().songs.usr_1).toBeUndefined();
  });

  it("does not count the other tab's minutes as this tab's", () => {
    const b = browser();
    const one = b.tab();
    const two = b.tab();
    one.practice.progress!.minutesByDay = { '2026-12-22': 10 };
    one.pp.save();
    two.pp.adoptOtherTab();
    expect(two.practice.progress!.minutesByDay?.['2026-12-22']).toBeUndefined();
  });

  it('one tab alone is saved as it is, without a merge', () => {
    const b = browser();
    const merge = vi.spyOn(PianoCore, 'mergeProgress');
    const one = b.tab();
    one.stars('fur_elise', 3);
    one.stars('fur_elise', 1);
    expect(b.saved().songs.fur_elise.sections.A1.stars).toBe(1);
    expect(merge).not.toHaveBeenCalled();
  });
});

describe('following the other tab', () => {
  afterEach(() => vi.useRealTimers());

  function follow(busy: { now: boolean }) {
    const target = new EventTarget();
    const adopt = vi.fn(() => true);
    const onAdopted = vi.fn();
    followOtherTabs({ target: target as never, isBusy: () => busy.now, adopt, onAdopted });
    const saved = (key: string | null) =>
      target.dispatchEvent(Object.assign(new Event('storage'), { key }));
    return { adopt, onAdopted, saved };
  }

  it('takes progress in at once, and ignores other keys', () => {
    const f = follow({ now: false });
    f.saved('pianoViz_prefs');
    expect(f.adopt).not.toHaveBeenCalled();
    f.saved(KEY);
    expect(f.onAdopted).toHaveBeenCalledTimes(1);
  });

  it('waits for a running section to end', () => {
    vi.useFakeTimers();
    const busy = { now: true };
    const f = follow(busy);
    f.saved(KEY);
    f.saved(KEY);
    vi.advanceTimersByTime(10_000);
    expect(f.adopt).not.toHaveBeenCalled();
    busy.now = false;
    vi.advanceTimersByTime(3000);
    expect(f.adopt).toHaveBeenCalledTimes(1);
  });
});
