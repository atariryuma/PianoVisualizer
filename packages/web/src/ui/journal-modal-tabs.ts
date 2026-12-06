// The journal modal's three tab bodies: repertoire, stamps and calendar.
//
// Split out of journal-modal.ts, which owns the modal's chrome (open / close,
// tab switching, the rollup, the pianist card) and decides when a tab is
// painted. Each function here rebuilds its tab from saved progress.

import * as PianoCore from '@piano/core';
import type { MasterySongDef, SongMastery, StampCategory, StampDef } from '@piano/core';
import type { JournalModalDeps, JournalSongRef } from './journal-modal-types';

const DIFFICULTY_ICONS: Record<NonNullable<JournalSongRef['difficulty']>, string> = {
  sprout: '🌱',
  leaf: '🌿',
  tree: '🌳',
  mountain: '🏔️',
};

function capitalize(s: string): string {
  return s.charAt(0).toUpperCase() + s.slice(1);
}

/** Visual tint per rarity — drives the stamp grid's badge color. */
const RARITY_CLASS: Record<string, string> = {
  common: 'rarity-common',
  rare: 'rarity-rare',
  epic: 'rarity-epic',
  legendary: 'rarity-legendary',
};

const CATEGORY_LABEL_KEY: Record<StampCategory, string> = {
  completion: 'stampCatCompletion',
  performance: 'stampCatPerformance',
  practice: 'stampCatPractice',
  milestone: 'stampCatMilestone',
};

/** Pick the seal-tier glyph + label key. */
export function sealGlyph(seal: SongMastery['seal']): { icon: string; labelKey: string } {
  switch (seal) {
    case 'platinum':
      return { icon: '💎', labelKey: 'sealPlatinum' };
    case 'gold':
      return { icon: '🥇', labelKey: 'sealGold' };
    case 'silver':
      return { icon: '🥈', labelKey: 'sealSilver' };
    case 'bronze':
      return { icon: '🥉', labelKey: 'sealBronze' };
    default:
      return { icon: '🌱', labelKey: 'sealNone' };
  }
}

export interface JournalTabsContext {
  deps: JournalModalDeps;
  /** The stamp set in force (deps.stamps, or the default one). */
  stamps: readonly StampDef[];
  songRefToDef: (s: JournalSongRef) => MasterySongDef;
}

export interface JournalTabs {
  renderRepertoireTab(): void;
  renderStampsTab(): void;
  renderCalendarTab(): void;
}

export function createJournalTabs(ctx: JournalTabsContext): JournalTabs {
  const { deps, stamps, songRefToDef } = ctx;

  function renderRepertoireTab(): void {
    const progress = deps.getProgress();
    const songs = deps.getSongs();
    const target = deps.dom.journalRepertoireList;
    target.innerHTML = '';

    for (const song of songs) {
      const def = songRefToDef(song);
      const sm = PianoCore.computeSongMastery(def, progress.songs?.[song.id]);
      const seal = sealGlyph(sm.seal);
      const book = document.createElement('div');
      book.className = 'jr-book' + (deps.selectSong ? ' jr-book-clickable' : '');
      book.dataset.songId = song.id;

      // Ring + percent
      const ring = document.createElement('div');
      ring.className = 'jr-ring jr-ring-' + sm.seal;
      ring.style.background =
        'conic-gradient(var(--jr-ring-on) ' + sm.percent + '%, var(--jr-ring-off) 0)';
      ring.innerHTML =
        '<div class="jr-ring-inner">' +
        // A number only once there is one: an untouched song keeps the ring's
        // sliver (it reads "in progress", not "0") but prints no "5%" — that
        // figure is the endowed floor, not something the player earned, and it
        // disagreed with the "0 / n" stars above it.
        (sm.touched ? '<span class="jr-ring-percent">' + sm.percent + '%</span>' : '') +
        '<span class="jr-ring-seal" title="' +
        deps.t(seal.labelKey) +
        '">' +
        seal.icon +
        '</span>' +
        '</div>';
      book.appendChild(ring);

      const body = document.createElement('div');
      body.className = 'jr-book-body';
      const title = document.createElement('div');
      title.className = 'jr-book-title';
      title.textContent = deps.t(song.titleKey);
      if (song.difficulty) {
        const diff = document.createElement('span');
        diff.className = 'jr-book-difficulty';
        diff.title = deps.t('difficulty' + capitalize(song.difficulty));
        diff.textContent = DIFFICULTY_ICONS[song.difficulty];
        title.appendChild(diff);
      }
      // 👑 = the full-song challenge was cleared (played start to finish,
      // ★1+). Separate axis from the seal ring: seals aggregate section
      // stars, the crown marks the actual play-through.
      const fullClear = PianoCore.computeFullSongChallenge(
        def.sectionIds,
        progress.songs?.[song.id]?.sections
      );
      if (fullClear.cleared) {
        const crown = document.createElement('span');
        crown.className = 'jr-book-fullclear';
        crown.title =
          deps.t('fullSongChallengeName') +
          ' · ' +
          '★'.repeat(fullClear.stars) +
          '☆'.repeat(3 - fullClear.stars);
        crown.textContent = '👑';
        title.appendChild(crown);
      }
      body.appendChild(title);

      if (song.composer) {
        const sub = document.createElement('div');
        sub.className = 'jr-book-composer';
        sub.textContent = song.composer;
        body.appendChild(sub);
      }

      // J2+J3: self-best line — the rhythm-game headline the app was already
      // storing but never showing. Best accuracy % + best combo, self-
      // referenced (own record, no peer / target). Only once the song is
      // touched (an untouched 0% / ×0 line reads as a scold, not a goal).
      if (sm.touched && (sm.bestPct > 0 || sm.bestCombo > 0)) {
        const best = document.createElement('div');
        best.className = 'jr-book-best';
        const parts: string[] = [];
        if (sm.bestPct > 0) parts.push(sm.bestPct + '%');
        if (sm.bestCombo > 0) parts.push('×' + sm.bestCombo + ' combo');
        best.textContent = deps.t('journalBestLabel') + ' ' + parts.join('  ');
        body.appendChild(best);
      }

      const dotsRow = document.createElement('div');
      dotsRow.className = 'jr-section-dots';
      for (const sec of sm.sections) {
        // No 🔒 state: sections are all playable from the start now, so a dot
        // only ever reports how many stars that part has.
        const dot = document.createElement('div');
        dot.className = 'jr-dot jr-dot-stars-' + sec.stars;
        const sectionNameKey = song.sections.find((s) => s.id === sec.id)?.nameKey ?? sec.id;
        dot.title =
          deps.t(sectionNameKey) + ' · ' + '★'.repeat(sec.stars) + '☆'.repeat(3 - sec.stars);
        dot.textContent = '★'.repeat(sec.stars) + '☆'.repeat(3 - sec.stars);
        dotsRow.appendChild(dot);
      }
      // 1曲チャレンジのドット — クリア済みならセクション列の末尾に 👑★n を
      // 並べる（この星は starsEarned/starsPossible にも算入されている）。
      if (sm.fullSongStars >= 1) {
        const dot = document.createElement('div');
        dot.className = 'jr-dot jr-dot-stars-' + sm.fullSongStars;
        dot.title =
          deps.t('fullSongChallengeName') +
          ' · ' +
          '★'.repeat(sm.fullSongStars) +
          '☆'.repeat(3 - sm.fullSongStars);
        dot.textContent = '★'.repeat(sm.fullSongStars) + '☆'.repeat(3 - sm.fullSongStars);
        dotsRow.appendChild(dot);
      }
      body.appendChild(dotsRow);

      const tempos = document.createElement('div');
      tempos.className = 'jr-tempo-pips';
      const sp = progress.songs?.[song.id];
      // A2: 実テンポ梯子 TEMPO_TIERS=[50,60,75,90,100]（50/60 は常時解放の支援
      // ティア）。以前は 50 を描かず 60 を最下段にしていて song-panel と不一致。
      //
      // The ladder is per SECTION now, and this row is a per-SONG trophy, so it
      // reports the slowest section's ceiling — the speed the whole song can be
      // played at. Lighting a pip off the fastest section would let the easy
      // opening claim "100 %" for a song that falls apart in the middle.
      const songTempo = PianoCore.highestTempoAllSections(
        sp?.sections ?? {},
        song.sections.map((x) => x.id)
      );
      for (const t of [50, 60, 75, 90, 100]) {
        const pip = document.createElement('span');
        const unlocked = t <= songTempo;
        pip.className = 'jr-tempo-pip' + (unlocked ? ' jr-tempo-pip-on' : '');
        pip.textContent = String(t);
        tempos.appendChild(pip);
      }
      // Only once the song is touched. 50 and 60 are open from the start, so an
      // unplayed song showed two gold pips — an achievement nobody had earned.
      if (sm.touched) body.appendChild(tempos);

      book.appendChild(body);

      if (deps.selectSong) {
        book.addEventListener('click', () => {
          deps.selectSong?.(song.id);
          close();
        });
      }
      target.appendChild(book);
    }

    if (songs.length === 0) {
      const empty = document.createElement('div');
      empty.className = 'jr-empty';
      empty.textContent = deps.t('journalEmptyRepertoire');
      target.appendChild(empty);
    }
  }

  function renderStampsTab(): void {
    const progress = deps.getProgress();
    const target = deps.dom.journalStampsGrid;
    target.innerHTML = '';

    const groups = PianoCore.groupStampsByCategory(stamps);
    for (const cat of ['completion', 'performance', 'practice', 'milestone'] as const) {
      const groupDefs = groups[cat];
      if (groupDefs.length === 0) continue;
      const section = document.createElement('div');
      section.className = 'jr-stamp-section';

      const label = document.createElement('div');
      label.className = 'jr-stamp-section-label';
      const earnedInCat = groupDefs.filter((s) => progress.earnedStamps?.[s.id]).length;
      label.innerHTML =
        '<span>' +
        deps.t(CATEGORY_LABEL_KEY[cat]) +
        '</span>' +
        '<span class="jr-stamp-count">' +
        earnedInCat +
        ' / ' +
        groupDefs.length +
        '</span>';
      section.appendChild(label);

      const grid = document.createElement('div');
      grid.className = 'jr-stamp-grid';
      for (const stamp of groupDefs) {
        const earned = !!progress.earnedStamps?.[stamp.id];
        const tile = document.createElement('div');
        tile.className =
          'jr-stamp' +
          (earned ? ' jr-stamp-on' : ' jr-stamp-off') +
          ' ' +
          RARITY_CLASS[stamp.rarity];
        const tipLine =
          earned && stamp.tipKey
            ? '<div class="jr-stamp-tip">' + deps.t(stamp.tipKey) + '</div>'
            : '';
        tile.innerHTML =
          '<div class="jr-stamp-icon">' +
          (earned ? stamp.icon : '❓') +
          '</div>' +
          '<div class="jr-stamp-name">' +
          (earned ? deps.t(stamp.nameKey) : deps.t('stampHidden')) +
          '</div>' +
          '<div class="jr-stamp-desc">' +
          deps.t(stamp.descKey) +
          '</div>' +
          tipLine;
        grid.appendChild(tile);
      }
      section.appendChild(grid);
      target.appendChild(section);
    }
  }

  function renderCalendarTab(): void {
    const progress = deps.getProgress();
    const target = deps.dom.journalCalendar;
    const activity = deps.dom.journalActivityList;
    target.innerHTML = '';
    activity.innerHTML = '';

    const DAYS = 30;
    const today = new Date();
    today.setHours(0, 0, 0, 0);
    const dayKeySet = new Set(progress.streakDays ?? []);

    // J5: build a per-day breakdown (song → section → {attempts, bestStars})
    // from history entries so a tapped day can show what was actually
    // practiced. The data was already collected as a bare Set but only used
    // for the on/off dot — now it drives a detail panel.
    const songs = deps.getSongs();
    const titleOf = new Map<string, string>();
    const secNameOf = new Map<string, string>(); // `${songId}:${secId}` → name
    for (const song of songs) {
      titleOf.set(song.id, deps.t(song.titleKey));
      for (const sec of song.sections) secNameOf.set(song.id + ':' + sec.id, deps.t(sec.nameKey));
    }
    interface DayItem {
      songId: string;
      secId: string;
      attempts: number;
      bestStars: number;
    }
    const detailByDay = new Map<string, Map<string, DayItem>>();
    for (const [songId, sp] of Object.entries(progress.songs ?? {})) {
      // Cloud sync carries progress but not score files, so a song added on
      // another device can be unknown here. Without a title the row would read
      // as a raw id ("usr_m3x…"). The day still shows as practised.
      if (!titleOf.has(songId)) continue;
      for (const [secId, hist] of Object.entries(sp.history ?? {})) {
        if (!Array.isArray(hist)) continue;
        for (const h of hist) {
          const rec = h as { d?: number; s?: number } | null;
          if (!rec || typeof rec !== 'object' || typeof rec.d !== 'number') continue;
          const key = deps.formatDateKey(new Date(rec.d));
          if (!detailByDay.has(key)) detailByDay.set(key, new Map());
          const dayMap = detailByDay.get(key)!;
          const mapKey = songId + ':' + secId;
          const cur = dayMap.get(mapKey) ?? { songId, secId, attempts: 0, bestStars: 0 };
          cur.attempts++;
          cur.bestStars = Math.max(cur.bestStars, rec.s ?? 0);
          dayMap.set(mapKey, cur);
        }
      }
    }

    // Detail panel — populated on cell tap (or the most recent practiced day
    // by default so it's never empty when there's history).
    const detail = document.createElement('div');
    detail.className = 'jr-cal-detail';

    const FULL_ID = PianoCore.FULL_SONG_SECTION_ID;
    const renderDayDetail = (key: string): void => {
      detail.innerHTML = '';
      const dayMap = detailByDay.get(key);
      const head = document.createElement('div');
      head.className = 'jr-cal-detail-head';
      head.textContent = key;
      detail.appendChild(head);
      if (!dayMap || dayMap.size === 0) {
        const none = document.createElement('div');
        none.className = 'jr-cal-detail-item';
        none.textContent = deps.t('calendarPracticed');
        detail.appendChild(none);
        return;
      }
      // Group by song, list sections with attempts + best stars.
      const items = Array.from(dayMap.values());
      for (const it of items) {
        const row = document.createElement('div');
        row.className = 'jr-cal-detail-item';
        const secName =
          it.secId === FULL_ID
            ? '👑 ' + deps.t('fullSongChallengeName')
            : (secNameOf.get(it.songId + ':' + it.secId) ?? it.secId);
        const stars = it.bestStars > 0 ? ' ' + '★'.repeat(it.bestStars) : '';
        row.textContent =
          (titleOf.get(it.songId) ?? it.songId) +
          ' · ' +
          secName +
          stars +
          (it.attempts > 1 ? ' ×' + it.attempts : '');
        detail.appendChild(row);
      }
    };

    let lastPracticedKey: string | null = null;
    for (let i = DAYS - 1; i >= 0; i--) {
      const d = new Date(today);
      d.setDate(today.getDate() - i);
      const key = deps.formatDateKey(d);
      const cell = document.createElement('div');
      const practiced = dayKeySet.has(key) || detailByDay.has(key);
      cell.className = 'jr-cal-cell' + (practiced ? ' jr-cal-cell-on' : '');
      cell.title = key + (practiced ? ' · ' + deps.t('calendarPracticed') : '');
      cell.textContent = String(d.getDate());
      if (practiced) {
        lastPracticedKey = key;
        cell.classList.add('jr-cal-cell-clickable');
        cell.addEventListener('click', () => {
          for (const c of target.querySelectorAll('.jr-cal-cell-sel'))
            c.classList.remove('jr-cal-cell-sel');
          cell.classList.add('jr-cal-cell-sel');
          renderDayDetail(key);
        });
      }
      target.appendChild(cell);
    }

    // Lifetime + best summary — loss-frame-free framing (Hanus & Fox 2015).
    const lifetimeDays = progress.streakDays?.length ?? 0;
    // Practice minutes — today + lifetime, cumulative-only (no goals, no
    // shortfall copy — banned-list). Hidden until the first minute lands
    // so a fresh install doesn't open on a row of zeros.
    const minutesByDay = progress.minutesByDay ?? {};
    const todayMin = Math.round(minutesByDay[deps.formatDateKey(today)] ?? 0);
    let lifetimeMin = 0;
    for (const v of Object.values(minutesByDay)) {
      if (Number.isFinite(v) && v > 0) lifetimeMin += v;
    }
    lifetimeMin = Math.round(lifetimeMin);
    const minuteStats =
      lifetimeMin >= 1
        ? '<div class="jr-cal-stat"><span class="jr-cal-stat-label">' +
          deps.t('calendarTodayMinutes') +
          '</span><span class="jr-cal-stat-value">' +
          deps.t('minutesValueFmt', { v: todayMin }) +
          '</span></div>' +
          '<div class="jr-cal-stat"><span class="jr-cal-stat-label">' +
          deps.t('calendarLifetimeMinutes') +
          '</span><span class="jr-cal-stat-value">' +
          deps.t('minutesValueFmt', { v: lifetimeMin }) +
          '</span></div>'
        : '';
    const summary = document.createElement('div');
    summary.className = 'jr-cal-summary';
    summary.innerHTML =
      '<div class="jr-cal-stat"><span class="jr-cal-stat-label">' +
      deps.t('calendarLifetimeDays') +
      '</span><span class="jr-cal-stat-value">' +
      lifetimeDays +
      '</span></div>' +
      '<div class="jr-cal-stat"><span class="jr-cal-stat-label">' +
      deps.t('calendarCurrentStreak') +
      '</span><span class="jr-cal-stat-value">' +
      // 非減少のベストストリークを表示（banned-list: 減少するストリークは出さない）。
      (progress.bestStreak ?? 0) +
      '</span></div>' +
      minuteStats;
    activity.appendChild(summary);

    // J5: seed the detail with the most recent practiced day so tapping is
    // discoverable (the panel isn't blank when there's history).
    if (lastPracticedKey && detailByDay.has(lastPracticedKey)) {
      renderDayDetail(lastPracticedKey);
      activity.appendChild(detail);
    }

    if (lifetimeDays === 0) {
      const empty = document.createElement('div');
      empty.className = 'jr-empty';
      empty.textContent = deps.t('journalEmptyCalendar');
      activity.appendChild(empty);
    }
  }

  return { renderRepertoireTab, renderStampsTab, renderCalendarTab };
}
