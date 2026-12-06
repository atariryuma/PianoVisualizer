// Title-screen song tiles: each tile carries its own progress.
//
// The shelf used to be a row of identical pills; where a player stood on each
// song was only in the journal, two taps away. A tile now says it itself:
// stars earned out of the stars there are, and a bar that fills to that end.
//
// Rules this keeps (CLAUDE.md, "Gamification: banned-list" and "Game Systems"):
//   - a touched song only. An untouched tile shows no "0 / 12" — the title
//     screen shows positive, self-referenced numbers and nothing else;
//   - the bar resolves: stars possible is a fixed, reachable end (every
//     section plus the full-song run at ★3), never an open-ended meter;
//   - stored stars never decrease, so neither does anything drawn here.
//
// It also carries the difficulty, as dots (●●○○) beside the progress.
//
// The tiles themselves are built elsewhere (the two built-ins are in
// index.html, added songs come from user-songs-ui.ts); this module only
// decorates whatever `.practice-song-btn[data-song]` it finds, so it has no
// ordering dependency on either.

import { computeSongMastery, type PracticeProgress } from '@piano/core';

export interface TitleSongTilesDom {
  startScreen: HTMLElement;
}

/** The difficulty scale, easiest first. Its position is the number of dots. */
export const DIFFICULTY_LEVELS = ['sprout', 'leaf', 'tree', 'mountain'] as const;
export type SongDifficulty = (typeof DIFFICULTY_LEVELS)[number];

export interface TitleSongRef {
  id: string;
  sections: ReadonlyArray<{ id: string }>;
  difficulty?: SongDifficulty;
}

export interface TitleSongTilesDeps {
  dom: TitleSongTilesDom;
  getSongs(): readonly TitleSongRef[];
  /** null until the progress document has been loaded. */
  getProgress(): PracticeProgress | null;
  t(key: string): string;
}

export interface TitleSongTiles {
  /** Repaint every tile from current progress. Safe to call at any time. */
  refresh(): void;
}

export function createTitleSongTiles(deps: TitleSongTilesDeps): TitleSongTiles {
  /** Difficulty as dots (●●○○): readable at tile size and in any language,
   *  which the level's emoji was not. The level's name is the label. */
  function levelMeter(difficulty: SongDifficulty): HTMLElement {
    const level = DIFFICULTY_LEVELS.indexOf(difficulty) + 1;
    const meter = document.createElement('span');
    meter.className = 'song-tile-level';
    const name = deps.t('difficulty' + difficulty[0].toUpperCase() + difficulty.slice(1));
    meter.setAttribute('role', 'img');
    meter.setAttribute('aria-label', name);
    meter.title = name;
    for (let i = 1; i <= DIFFICULTY_LEVELS.length; i++) {
      const dot = document.createElement('span');
      dot.className = i <= level ? 'song-tile-level-dot on' : 'song-tile-level-dot';
      meter.appendChild(dot);
    }
    return meter;
  }

  function progressRow(earned: number, possible: number): HTMLElement {
    const row = document.createElement('span');
    row.className = 'song-tile-progress';
    const stars = document.createElement('span');
    stars.className = 'song-tile-stars';
    stars.textContent = '★ ' + earned + ' / ' + possible;
    const bar = document.createElement('span');
    bar.className = 'song-tile-bar';
    const fill = document.createElement('span');
    fill.className = 'song-tile-bar-fill';
    fill.style.width = Math.min(100, Math.round((earned / possible) * 100)) + '%';
    bar.appendChild(fill);
    row.appendChild(stars);
    row.appendChild(bar);
    return row;
  }

  function refresh(): void {
    const progress = deps.getProgress();
    const byId = new Map(deps.getSongs().map((s) => [s.id, s]));
    const tiles = deps.dom.startScreen.querySelectorAll<HTMLElement>(
      '.practice-song-btn[data-song]'
    );
    tiles.forEach((tile) => {
      tile.querySelector('.song-tile-meta')?.remove();
      const song = byId.get(tile.getAttribute('data-song') ?? '');
      if (!song) return;
      const meta = document.createElement('span');
      meta.className = 'song-tile-meta';
      if (song.difficulty) meta.appendChild(levelMeter(song.difficulty));
      if (progress) {
        const m = computeSongMastery(
          { id: song.id, sectionIds: song.sections.map((s) => s.id) },
          progress.songs?.[song.id]
        );
        if (m.touched && m.starsPossible > 0) {
          meta.appendChild(progressRow(m.starsEarned, m.starsPossible));
        }
      }
      if (meta.childElementCount > 0) tile.appendChild(meta);
    });
  }

  return { refresh };
}
