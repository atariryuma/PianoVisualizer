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
// The tiles themselves are built elsewhere (the two built-ins are in
// index.html, added songs come from user-songs-ui.ts); this module only
// decorates whatever `.practice-song-btn[data-song]` it finds, so it has no
// ordering dependency on either.

import { computeSongMastery, type PracticeProgress } from '@piano/core';

export interface TitleSongTilesDom {
  startScreen: HTMLElement;
}

export interface TitleSongRef {
  id: string;
  sections: ReadonlyArray<{ id: string }>;
}

export interface TitleSongTilesDeps {
  dom: TitleSongTilesDom;
  getSongs(): readonly TitleSongRef[];
  /** null until the progress document has been loaded. */
  getProgress(): PracticeProgress | null;
}

export interface TitleSongTiles {
  /** Repaint every tile from current progress. Safe to call at any time. */
  refresh(): void;
}

export function createTitleSongTiles(deps: TitleSongTilesDeps): TitleSongTiles {
  function refresh(): void {
    const progress = deps.getProgress();
    const byId = new Map(deps.getSongs().map((s) => [s.id, s]));
    const tiles = deps.dom.startScreen.querySelectorAll<HTMLElement>(
      '.practice-song-btn[data-song]'
    );
    tiles.forEach((tile) => {
      tile.querySelector('.song-tile-progress')?.remove();
      const song = byId.get(tile.getAttribute('data-song') ?? '');
      if (!song || !progress) return;
      const m = computeSongMastery(
        { id: song.id, sectionIds: song.sections.map((s) => s.id) },
        progress.songs?.[song.id]
      );
      if (!m.touched || m.starsPossible <= 0) return;

      const row = document.createElement('span');
      row.className = 'song-tile-progress';
      const stars = document.createElement('span');
      stars.className = 'song-tile-stars';
      stars.textContent = '★ ' + m.starsEarned + ' / ' + m.starsPossible;
      const bar = document.createElement('span');
      bar.className = 'song-tile-bar';
      const fill = document.createElement('span');
      fill.className = 'song-tile-bar-fill';
      const pct = Math.min(100, Math.round((m.starsEarned / m.starsPossible) * 100));
      fill.style.width = pct + '%';
      bar.appendChild(fill);
      row.appendChild(stars);
      row.appendChild(bar);
      tile.appendChild(row);
    });
  }

  return { refresh };
}
