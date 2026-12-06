// Practice journal modal (0.14) — 3 tabs (repertoire / stamps / calendar)
// plus title-screen mastery strip and result-card stamp-earned rows.

import * as PianoCore from '@piano/core';
import type { MasterySongDef, StampDef, StampContext } from '@piano/core';
import { ADD_SONG_SENTINEL } from '../practice/result-card';
import type {
  JournalAttemptInput,
  JournalModal,
  JournalModalDeps,
  JournalSongRef,
  JournalTab,
} from './journal-modal-types';
import { createJournalTabs, sealGlyph } from './journal-modal-tabs';
import { iconHtml, setIconLabel } from './icons';

// The types moved to journal-modal-types.ts; importers keep using this module.
export type * from './journal-modal-types';

const TAB_IDS: readonly JournalTab[] = ['repertoire', 'stamps', 'calendar'] as const;

/** Local-time Monday at 00:00 for the ISO week containing `d`. */
function startOfIsoWeek(d: Date): Date {
  const out = new Date(d);
  out.setHours(0, 0, 0, 0);
  const dow = out.getDay() || 7; // Sun=7 in ISO terms
  out.setDate(out.getDate() - (dow - 1));
  return out;
}

export function createJournalModal(deps: JournalModalDeps): JournalModal {
  const stamps = deps.stamps ?? PianoCore.DEFAULT_STAMPS;

  function songRefToDef(s: JournalSongRef): MasterySongDef {
    return { id: s.id, sectionIds: s.sections.map((sec) => sec.id) };
  }

  const { renderRepertoireTab, renderStampsTab, renderCalendarTab } = createJournalTabs({
    deps,
    stamps,
    songRefToDef,
  });

  function setActiveTab(tab: JournalTab): void {
    const buttons = deps.dom.journalModal.querySelectorAll('.journal-tab');
    buttons.forEach((b) => {
      const el = b as HTMLElement;
      const isActive = el.dataset.tab === tab;
      el.classList.toggle('active', isActive);
    });
    const bodies = deps.dom.journalModal.querySelectorAll('.journal-tab-body');
    bodies.forEach((b) => {
      const el = b as HTMLElement;
      const isActive = el.dataset.tabBody === tab;
      el.hidden = !isActive;
    });
  }

  function renderLibraryRollup(): void {
    const progress = deps.getProgress();
    const songs = deps.getSongs().map(songRefToDef);
    const lib = PianoCore.computeLibraryMastery(songs, progress);
    const earnedCount = Object.keys(progress.earnedStamps ?? {}).length;
    const totalStamps = stamps.length;

    // Weekly growth (positive-only): collect every section's attempts and ask
    // the library-growth aggregate for the best axis the kid improved this
    // week. Defensive iteration mirrors the calendar tab's history walk.
    const weekStartMs = startOfIsoWeek(new Date()).getTime();
    const sectionAttempts: Array<Array<{ d: number; a: number; t: number }>> = [];
    for (const sp of Object.values(progress.songs ?? {})) {
      for (const hist of Object.values(sp.history ?? {})) {
        if (!Array.isArray(hist)) continue;
        const rows: Array<{ d: number; a: number; t: number }> = [];
        for (const h of hist) {
          if (
            h != null &&
            typeof h === 'object' &&
            typeof (h as { d?: unknown }).d === 'number' &&
            typeof (h as { a?: unknown }).a === 'number' &&
            typeof (h as { t?: unknown }).t === 'number'
          ) {
            const e = h as { d: number; a: number; t: number };
            rows.push({ d: e.d, a: e.a, t: e.t });
          }
        }
        if (rows.length) sectionAttempts.push(rows);
      }
    }
    const growth = PianoCore.weeklyLibraryGrowth(sectionAttempts, weekStartMs);
    let growthRow = '';
    if (growth.axis) {
      const fmt = growth.axis === 'accuracy' ? 'rollupGrowthAccFmt' : 'rollupGrowthTimeFmt';
      growthRow =
        '<div class="rollup-row rollup-growth">' +
        '<span class="rollup-icon">' +
        iconHtml('growth') +
        '</span>' +
        '<span class="rollup-label">' +
        deps.t('rollupGrowthLabel') +
        '</span>' +
        '<span class="rollup-value">' +
        deps.t(fmt, { v: growth.gainPct }) +
        '</span>' +
        '</div>';
    }

    // Medals row — surfaces gold/platinum song counts (previously computed but
    // never shown). Only once at least one medal exists, so a fresh start
    // doesn't open on an empty "🥇 0  💎 0".
    let medalsRow = '';
    if (lib.songsGold > 0 || lib.songsPlatinum > 0) {
      medalsRow =
        '<div class="rollup-row">' +
        '<span class="rollup-icon">' +
        iconHtml('best') +
        '</span>' +
        '<span class="rollup-label">' +
        deps.t('rollupSealsLabel') +
        '</span>' +
        '<span class="rollup-value">' +
        deps.t('rollupSealsFmt', { gold: lib.songsGold, plat: lib.songsPlatinum }) +
        '</span>' +
        '</div>';
    }

    // Capstone row — a positive-only "how far across the whole library"
    // acknowledgment so mastery is celebrated instead of dead-ending silently.
    const completion = PianoCore.computeLibraryCompletion(songs, progress);
    let capstoneRow = '';
    if (completion.milestone) {
      const key =
        'capstone' + completion.milestone[0].toUpperCase() + completion.milestone.slice(1);
      capstoneRow =
        '<div class="rollup-row rollup-capstone">' +
        '<span class="rollup-icon">' +
        iconHtml('highlight') +
        '</span>' +
        '<span class="rollup-label">' +
        deps.t('capstoneLabel') +
        '</span>' +
        '<span class="rollup-value">' +
        deps.t(key) +
        '</span>' +
        '</div>';
    }

    deps.dom.journalLibraryRollup.innerHTML =
      '<div class="rollup-row">' +
      '<span class="rollup-icon">' +
      iconHtml('star') +
      '</span>' +
      '<span class="rollup-label">' +
      deps.t('rollupStarsLabel') +
      '</span>' +
      '<span class="rollup-value">' +
      deps.t('rollupStarsFmt', { earned: lib.starsEarned, total: lib.starsPossible }) +
      '</span>' +
      // Positive numbers only: no "0%" before the first star.
      (lib.starsEarned > 0 ? '<span class="rollup-percent">' + lib.percent + '%</span>' : '') +
      '</div>' +
      '<div class="rollup-row">' +
      '<span class="rollup-icon">' +
      iconHtml('stamp') +
      '</span>' +
      '<span class="rollup-label">' +
      deps.t('rollupStampsLabel') +
      '</span>' +
      '<span class="rollup-value">' +
      deps.t('rollupStampsFmt', { earned: earnedCount, total: totalStamps }) +
      '</span>' +
      '</div>' +
      '<div class="rollup-row">' +
      '<span class="rollup-icon">' +
      iconHtml('calendar') +
      '</span>' +
      '<span class="rollup-label">' +
      deps.t('rollupDaysLabel') +
      '</span>' +
      '<span class="rollup-value">' +
      deps.t('rollupDaysFmt', { n: progress.streakDays?.length ?? 0 }) +
      '</span>' +
      '</div>' +
      medalsRow +
      growthRow +
      capstoneRow;
  }

  function renderPianistCard(): void {
    const target = deps.dom.journalPianistCard;
    if (!target || !deps.getPianistIdentity) {
      if (target) target.innerHTML = '';
      return;
    }
    const id = deps.getPianistIdentity();
    target.innerHTML = '';
    target.classList.toggle('is-empty', !id.name);

    if (!id.name) {
      const cta = document.createElement('button');
      cta.className = 'pianist-card-cta';
      cta.textContent = deps.t('pianistCardCta');
      cta.addEventListener('click', openEditor);
      target.appendChild(cta);
      return;
    }

    const avatar = document.createElement('div');
    avatar.className = 'pianist-card-avatar';
    avatar.textContent = id.avatar ?? '🎹';
    target.appendChild(avatar);

    const body = document.createElement('div');
    body.className = 'pianist-card-body';
    const name = document.createElement('div');
    name.className = 'pianist-card-name';
    name.textContent = id.name;
    body.appendChild(name);

    if (id.commitYear) {
      const sub = document.createElement('div');
      sub.className = 'pianist-card-commit';
      const today = new Date();
      // Approximate days remaining — uses Jan 1 of commit year as the
      // anchor so kids see a tangible countdown without us asking for
      // a month/day. Negative values fall back to a "goal reached" copy.
      const goalMs = new Date(id.commitYear, 0, 1).getTime();
      const daysLeft = Math.round((goalMs - today.getTime()) / 86400000);
      if (daysLeft > 0) {
        sub.textContent =
          deps.t('pianistCommitFmt', { y: id.commitYear }) +
          ' · ' +
          deps.t('pianistDaysLeftFmt', { n: daysLeft });
      } else {
        sub.textContent = deps.t('pianistGoalReached');
      }
      body.appendChild(sub);
    }
    target.appendChild(body);

    const edit = document.createElement('button');
    edit.className = 'pianist-card-edit';
    setIconLabel(edit, 'edit');
    edit.title = deps.t('pianistEditTitle');
    edit.setAttribute('aria-label', deps.t('pianistEditTitle'));
    edit.addEventListener('click', openEditor);
    target.appendChild(edit);
  }

  function openEditor(): void {
    deps.openPianistEditor?.();
  }

  function renderWeeklyMeter(): void {
    const target = deps.dom.journalWeeklyMeter;
    if (!target) return;
    const progress = deps.getProgress();
    const days = progress.streakDays ?? [];
    if (days.length === 0) {
      target.innerHTML = '';
      return;
    }
    const now = new Date();
    const monday = startOfIsoWeek(now);
    const weekDays = new Set<string>();
    for (let i = 0; i < 7; i++) {
      const d = new Date(monday);
      d.setDate(monday.getDate() + i);
      weekDays.add(deps.formatDateKey(d));
    }
    let count = 0;
    for (const k of days) if (weekDays.has(k)) count++;
    const target3 = 3;
    const reached = count >= target3;
    target.innerHTML =
      '<div class="weekly-meter-row">' +
      '<span class="weekly-meter-label">' +
      deps.t('weeklyMeterLabel') +
      '</span>' +
      '<span class="weekly-meter-value' +
      (reached ? ' weekly-meter-reached' : '') +
      '">' +
      deps.t('weeklyMeterFmt', { n: count, target: target3 }) +
      (reached ? ' ✓' : '') +
      '</span>' +
      '</div>';
  }

  function render(): void {
    renderPianistCard();
    renderWeeklyMeter();
    renderLibraryRollup();
    renderRepertoireTab();
    renderStampsTab();
    renderCalendarTab();
  }

  function renderLibraryStrip(): void {
    const progress = deps.getProgress();
    const songRefs = deps.getSongs();
    const target = deps.dom.libraryMasteryStrip;
    target.innerHTML = '';
    if (songRefs.length === 0) return;

    const songs = songRefs.map(songRefToDef);
    const lib = PianoCore.computeLibraryMastery(songs, progress);
    const earnedStamps = Object.keys(progress.earnedStamps ?? {}).length;

    const stats = document.createElement('div');
    stats.className = 'lib-strip-stats';
    for (const [icon, key, vars] of [
      ['star', 'libStripStarsFmt', { earned: lib.starsEarned, total: lib.starsPossible }],
      ['stamp', 'libStripStampsFmt', { n: earnedStamps }],
      ['calendar', 'libStripDaysFmt', { n: progress.streakDays?.length ?? 0 }],
    ] as const) {
      const span = document.createElement('span');
      span.className = 'lib-strip-stat';
      setIconLabel(span, icon, deps.t(key, vars));
      stats.appendChild(span);
    }
    target.appendChild(stats);

    // titleKey resolves to a translated string the user can author via the
    // rename-song flow — must NOT round-trip through innerHTML.
    const near = PianoCore.pickNearCompletion(songs, progress, 1);
    if (near.length > 0) {
      const songRef = songRefs.find((s) => s.id === near[0].songId);
      if (songRef) {
        const nearEl = document.createElement('div');
        nearEl.className = 'lib-strip-near';
        nearEl.textContent = deps.t('libStripNearFmt', {
          song: deps.t(songRef.titleKey),
          n: near[0].starsToNext,
        });
        target.appendChild(nearEl);
      }
    }

    // Endgame capstone chip on the title screen — the library-wide milestone is
    // celebrated where the kid starts, not buried in the journal.
    const completion = PianoCore.computeLibraryCompletion(songs, progress);
    if (completion.milestone) {
      const key =
        'capstone' + completion.milestone[0].toUpperCase() + completion.milestone.slice(1);
      const capEl = document.createElement('div');
      capEl.className = 'lib-strip-capstone';
      capEl.textContent = deps.t(key);
      target.appendChild(capEl);
    }
  }

  function renderStampsEarned(ids: readonly string[]): void {
    const target = deps.dom.resStampsEarned;
    if (!target) return;
    target.innerHTML = '';
    if (ids.length === 0) return;
    for (const id of ids) {
      const def = stamps.find((s) => s.id === id);
      if (!def) continue;
      const row = document.createElement('div');
      row.className = 'jr-earned-row';
      const head = document.createElement('div');
      head.className = 'jr-earned-head';
      const icon = document.createElement('span');
      icon.className = 'jr-earned-icon';
      icon.textContent = def.icon;
      const name = document.createElement('span');
      name.className = 'jr-earned-name';
      name.textContent = deps.t(def.nameKey);
      const burst = document.createElement('span');
      burst.className = 'jr-earned-burst';
      burst.textContent = '+1';
      head.appendChild(icon);
      head.appendChild(name);
      head.appendChild(burst);
      row.appendChild(head);
      if (def.tipKey) {
        const tip = document.createElement('div');
        tip.className = 'jr-earned-tip';
        tip.textContent = deps.t(def.tipKey);
        row.appendChild(tip);
      }
      target.appendChild(row);
    }
  }

  function getStampDef(id: string): StampDef | undefined {
    return stamps.find((s) => s.id === id);
  }

  function pickStretchSong(excludeSongId: string): string | null {
    const songRefs = deps.getSongs();
    const songs = songRefs.map(songRefToDef);
    const progress = deps.getProgress();
    const near = PianoCore.pickNearCompletion(songs, progress, songs.length);
    for (const entry of near) {
      if (entry.songId !== excludeSongId) return entry.songId;
    }
    // Endgame: no song left to push toward its next seal. If the kid has
    // actually maxed songs out (something is touched, so `near` is empty
    // because every touched song is platinum — not because nothing's played),
    // route to "add more free songs" instead of hiding the button (the old
    // dead-end). ADD_SONG_SENTINEL is intercepted by the shell's stretch click.
    if (near.length === 0) {
      const lib = PianoCore.computeLibraryMastery(songs, progress);
      if (lib.songsTouched > 0) return ADD_SONG_SENTINEL;
    }
    return null;
  }

  function clearSectionBannerHint(): void {
    const target = deps.dom.sectionBannerHint;
    if (!target) return;
    if (target.textContent !== '') target.textContent = '';
    target.classList.remove('show');
  }

  function paintSectionBannerHint(songId: string): void {
    const target = deps.dom.sectionBannerHint;
    if (!target) return;
    const songRef = deps.getSongs().find((s) => s.id === songId);
    if (!songRef) return clearSectionBannerHint();
    const near = PianoCore.pickNearCompletion([songRefToDef(songRef)], deps.getProgress(), 1);
    if (near.length === 0 || near[0].starsToNext <= 0) return clearSectionBannerHint();
    const entry = near[0];
    // Text only — visibility is owned by showSectionBanner (practice-timings),
    // which flashes the hint together with the section banner's 2.6s arc.
    // Painting `.show` here left the chip permanently mid-screen (it used to
    // stay from song-select until the next clear — the "stuck chip" bug).
    target.textContent = deps.t('sectionBannerHintFmt', {
      n: entry.starsToNext,
      seal: deps.t(sealGlyph(entry.nextSeal).labelKey),
    });
    target.classList.remove('show');
  }

  function applyAttempt(input: JournalAttemptInput): readonly string[] {
    const progress = deps.getProgress();
    // The song's REAL section IDs — so the "whole song" stamps evaluate the
    // sections the song actually has, not the phantom A1/B/A2 that
    // getSongProgress injects (a 1-section import must not need a never-
    // existent B/A2). Same source mastery uses (songRefToDef).
    const song = deps.getSongs().find((s) => s.id === input.songId);
    const ctx: StampContext = {
      progress,
      attempt: input,
      sectionIds: song ? song.sections.map((s) => s.id) : [],
      sessionPeakFlow: deps.getSessionPeakFlow?.(),
      knownSongIds: deps.getSongs().map((s) => s.id),
    };
    const { newlyEarned } = PianoCore.applyStampEvaluation(ctx, stamps);
    if (newlyEarned.length > 0) {
      deps.saveProgress();
      // SE（最小版）: スタンプ獲得という「節目」だけ、結果画面で控えめな祝福音を
      // 1回鳴らす。演奏中ではないので音楽と競合しない。成果contingentではなく
      // マイルストーン祝福（banned-list 準拠の装飾）。
      deps.playStampCelebration?.();
    }
    renderStampsEarned(newlyEarned);
    renderLibraryStrip();
    paintSectionBannerHint(input.songId);
    return newlyEarned;
  }

  function open(initialTab: JournalTab = 'repertoire'): void {
    if (!TAB_IDS.includes(initialTab)) initialTab = 'repertoire';
    render();
    setActiveTab(initialTab);
    deps.dom.journalModal.classList.add('visible');
    // G5: 設定/add-song/section-editor と同様にフォーカストラップ＋復元を通す
    // （Tab がモーダル内に留まり、閉じたら元の要素へフォーカスが戻る）。
    deps.modalFocus?.open(deps.dom.journalModal);
  }

  function close(): void {
    deps.dom.journalModal.classList.remove('visible');
    deps.modalFocus?.close(deps.dom.journalModal);
  }

  function isOpen(): boolean {
    return deps.dom.journalModal.classList.contains('visible');
  }

  // Wire button + tabs + close once at construction.
  deps.dom.journalBtn.addEventListener('click', () => open());
  deps.dom.journalCloseBtn.addEventListener('click', () => close());
  deps.dom.journalModal.addEventListener('click', (e) => {
    const tgt = e.target as HTMLElement;
    if (tgt === deps.dom.journalModal) close(); // backdrop click
    const tabBtn = tgt.closest('.journal-tab') as HTMLElement | null;
    if (tabBtn && deps.dom.journalModal.contains(tabBtn)) {
      const tab = tabBtn.dataset.tab as JournalTab | undefined;
      if (tab && TAB_IDS.includes(tab)) setActiveTab(tab);
    }
  });

  return {
    open,
    close,
    render,
    renderLibraryStrip,
    renderStampsEarned,
    applyAttempt,
    getStampDef,
    paintSectionBannerHint,
    pickStretchSong,
    isOpen,
  };
}
