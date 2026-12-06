// The journal modal's contracts: the song shape it is fed, its DOM bag, its
// deps and its public surface. Types only.

import type { PracticeProgress, StampDef } from '@piano/core';

/** Minimum shape the modal needs to know about each song. The shell
 *  feeds a list assembled from its SONGS registry (built-in + user). */
export interface JournalSongRef {
  id: string;
  titleKey: string;
  composer?: string;
  /** Kid-friendly difficulty band — drives the 🌱/🌿/🌳/🏔️ badge. */
  difficulty?: 'sprout' | 'leaf' | 'tree' | 'mountain';
  sections: Array<{ id: string; nameKey: string }>;
}

export interface JournalModalDom {
  journalBtn: HTMLElement;
  journalModal: HTMLElement;
  journalCloseBtn: HTMLElement;
  journalPianistCard: HTMLElement;
  journalWeeklyMeter: HTMLElement;
  journalLibraryRollup: HTMLElement;
  journalRepertoireList: HTMLElement;
  journalStampsGrid: HTMLElement;
  journalCalendar: HTMLElement;
  journalActivityList: HTMLElement;
  libraryMasteryStrip: HTMLElement;
  resStampsEarned: HTMLElement;
  sectionBannerHint: HTMLElement;
}

export interface PianistIdentity {
  name?: string;
  commitYear?: number;
  avatar?: string;
}

export interface JournalModalDeps {
  dom: JournalModalDom;
  /** G5: モーダルのフォーカストラップ＋復元（settings/add-song と共通）。
   *  省略可（テスト/非対応環境では素の class トグルにフォールバック）。 */
  modalFocus?: { open(el: HTMLElement): void; close(el: HTMLElement): void };
  /** Live progress accessor — fresh fetch each call so re-opens after
   *  practice see the latest stars/stamps without re-injecting deps. */
  getProgress(): PracticeProgress;
  /** Live song-list accessor — built-in + user songs merged. The
   *  caller decides order. */
  getSongs(): readonly JournalSongRef[];
  /** Persist progress to localStorage. Called after stamp evaluation
   *  mutates `progress.earnedStamps`. */
  saveProgress(): void;
  /** SE（最小版）: スタンプ新規獲得時に結果画面で1回だけ鳴らす控えめな祝福音。
   *  演奏中は鳴らさない（音楽と競合させない）。省略可。 */
  playStampCelebration?(): void;
  /** Live session peak-flow accessor — feeds flow_peak_80 /
   *  flow_peak_max predicates. Optional; missing returns 0. */
  getSessionPeakFlow?(): number;
  /** Stamp definitions table — defaults to DEFAULT_STAMPS, swappable
   *  for tests. */
  stamps?: readonly StampDef[];
  /** i18n translator. */
  t(key: string, vars?: Record<string, string | number>): string;
  /** Format a Date as YYYY-MM-DD (PianoCore.formatDateKey). */
  formatDateKey(d: Date): string;
  /** Optional: jump the kid into a song's panel from the repertoire
   *  tab. When provided, each book becomes clickable. */
  selectSong?: (songId: string) => void;
  /** Live read of the pianist identity stored in prefs. Optional —
   *  modal hides the card when omitted (preserves backward compat). */
  getPianistIdentity?(): PianistIdentity;
  /** Persist the kid's chosen name + commit-year. */
  setPianistIdentity?(id: PianistIdentity): void;
  /** Open the pianist-edit modal. Owned by the shell so the modal can
   *  re-paint its inputs from current prefs before opening. */
  openPianistEditor?(): void;
}

/** Shape result-card hands the journal at section-complete time. */
export interface JournalAttemptInput {
  songId: string;
  sectionId: string;
  stars: number;
  accPct: number;
  tempoPct: number;
  sectionBestCombo: number;
  isListenMode: boolean;
  priorStars: number;
  priorBestPct: number;
}

export interface JournalModal {
  open(initialTab?: JournalTab): void;
  close(): void;
  render(): void;
  renderLibraryStrip(): void;
  renderStampsEarned(ids: readonly string[]): void;
  /** Apply a just-completed attempt — runs stamp evaluation, persists,
   *  paints the +1 strip on the result-card, and refreshes the
   *  library-mastery strip on the title screen. Returns the IDs awarded
   *  this attempt so the caller can also log them. */
  applyAttempt(input: JournalAttemptInput): readonly string[];
  /** Look up a stamp definition by ID — used by the shell to inspect
   *  rarity for layered celebration effects. */
  getStampDef(id: string): StampDef | undefined;
  /** Paint the section-banner hint line for a song. No-op when the
   *  song has no near-completion target (clears any prior hint text). */
  paintSectionBannerHint(songId: string): void;
  /** Return the top near-completion song id that isn't `excludeSongId`,
   *  or null if no other song is close to a seal upgrade. Used by the
   *  result-card's "Stretch piece" button to feed forward to a new piece. */
  pickStretchSong(excludeSongId: string): string | null;
  isOpen(): boolean;
}

export type JournalTab = 'repertoire' | 'stamps' | 'calendar';
