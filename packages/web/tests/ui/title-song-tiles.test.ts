// @vitest-environment happy-dom
// Title-screen song tiles: progress on the tile, for touched songs only.

import { describe, it, expect, beforeEach } from 'vitest';
import { defaultPracticeProgress, defaultSongProgress, type PracticeProgress } from '@piano/core';
import { createTitleSongTiles } from '../../src/ui/title-song-tiles';

const SONGS = [
  { id: 'fur_elise', sections: [{ id: 'A1' }, { id: 'B' }, { id: 'A2' }] },
  { id: 'alla_turca', sections: [{ id: 'A' }, { id: 'B' }] },
];

function setup(progress: PracticeProgress | null) {
  document.body.innerHTML = `
    <div id="startScreen">
      <button class="practice-song-btn" data-song="fur_elise"><span class="mode-btn-label">F</span></button>
      <button class="practice-song-btn" data-song="alla_turca"><span class="mode-btn-label">T</span></button>
      <button class="practice-song-btn" data-song="gone"><span class="mode-btn-label">?</span></button>
    </div>`;
  const startScreen = document.getElementById('startScreen') as HTMLElement;
  const tiles = createTitleSongTiles({
    dom: { startScreen },
    getSongs: () => SONGS,
    getProgress: () => progress,
  });
  const row = (id: string) =>
    startScreen.querySelector(`[data-song="${id}"] .song-tile-progress`) as HTMLElement | null;
  return { tiles, row, startScreen };
}

function progressWith(stars: Record<string, number>): PracticeProgress {
  const p = defaultPracticeProgress();
  const sections: Record<string, { stars: number; bestPct: number }> = {};
  for (const [id, s] of Object.entries(stars)) sections[id] = { stars: s, bestPct: 80 };
  p.songs.fur_elise = { ...defaultSongProgress(), sections };
  return p;
}

describe('title song tiles', () => {
  beforeEach(() => {
    document.body.innerHTML = '';
  });

  it('shows stars out of the reachable total (sections + the full-song run) on a touched song', () => {
    const { tiles, row } = setup(progressWith({ A1: 3, B: 1 }));
    tiles.refresh();
    const r = row('fur_elise')!;
    expect(r.querySelector('.song-tile-stars')!.textContent).toBe('★ 4 / 12');
    expect((r.querySelector('.song-tile-bar-fill') as HTMLElement).style.width).toBe('33%');
  });

  it('says nothing on an untouched song: no "0 / n"', () => {
    const { tiles, row } = setup(progressWith({ A1: 2 }));
    tiles.refresh();
    expect(row('alla_turca')).toBeNull();
  });

  it('the bar completes exactly when every star is earned', () => {
    const { tiles, row } = setup(progressWith({ A1: 3, B: 3, A2: 3, __full: 3 }));
    tiles.refresh();
    const r = row('fur_elise')!;
    expect(r.querySelector('.song-tile-stars')!.textContent).toBe('★ 12 / 12');
    expect((r.querySelector('.song-tile-bar-fill') as HTMLElement).style.width).toBe('100%');
  });

  it('repaints in place instead of stacking rows', () => {
    const { tiles, startScreen } = setup(progressWith({ A1: 1 }));
    tiles.refresh();
    tiles.refresh();
    expect(startScreen.querySelectorAll('.song-tile-progress').length).toBe(1);
  });

  it('survives progress that has not loaded and a tile for an unknown song', () => {
    const { tiles, startScreen } = setup(null);
    expect(() => tiles.refresh()).not.toThrow();
    expect(startScreen.querySelectorAll('.song-tile-progress').length).toBe(0);
  });
});
