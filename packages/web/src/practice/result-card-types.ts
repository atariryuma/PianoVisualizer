// The result card's contracts: what it reads from practice state, the snapshot
// a finished run leaves behind, its DOM bag and its deps. Types only.

import type {
  JudgeStrictness,
  JudgeSummary,
  JudgeTally,
  PracticeMode,
  SectionFocus,
} from '@piano/core';

/** Practice slice the module reads + writes. */
export interface ResultCardPracticeRef {
  enabled: boolean;
  mode: PracticeMode;
  sectionIdx: number;
  fullSongMode: boolean;
  tempoPct: number;
  /** One-hand filter — read so the retry-with-support button doesn't
   *  suggest "right hand only" when a hand filter is already active. */
  handFilter?: 'L' | 'R' | null;
  hits: number;
  misses: number;
  /** 誤打カウント（rhythm × MIDI）— 0 超で事実行を表示（減点なし）。 */
  extraPresses?: number;
  sectionCombo: number;
  sectionBestCombo: number;
  timingScoreSum: number;
  durationScoreSum: number;
  durationScoredCount: number;
  /** Per-note judgement counts for the attempt just finished. Snapshotted
   *  (copied) into `_lastResult` so the breakdown survives the next section
   *  start, which resets this object in place. */
  judge?: JudgeTally;
  _completing: boolean;
  _sectionTargetCount?: number;
  pendingHolds: { clear(): void };
  progress: { streakCount?: number } | null;
  _lastResult: ResultSnapshot | null;
}

/** Snapshot retained on `practice._lastResult` so renderResultCard can
 *  re-paint on a language change without re-running scoring. */
export interface ResultSnapshot {
  mode: PracticeMode;
  secId: string;
  fullSong?: boolean;
  stars: number;
  unlockedTempo: number | null;
  streakDays: number | null;
  /** Trailing run of 0-star attempts ending at this one. >=2 escalates
   *  the tier0 copy to gentler "tough section" framing + Listen hint. */
  zeroStarStreak?: number;
  /** Knowledge-of-Performance coaching for this run (strength + next step
   *  + which stat row to emphasise). null on ★3 (mastery — celebrate, don't
   *  coach) and on listen/guided. Retained so a langchange re-render keeps
   *  the tip without re-scoring. */
  focus?: SectionFocus | null;
  /** One-tap "retry with support" strategy shown on a 0-star scored run
   *  (listen-first / one-hand / slower tempo — from planSectionScaffold).
   *  null/undefined hides the button. Snapshot-retained for langchange. */
  retryStrategy?: 'listen' | 'oneHand' | 'slowTempo' | null;
  /** Resolved slower tempo (%) when retryStrategy === 'slowTempo'. */
  retryTempo?: number | null;
  /** Tempo % the section was just played at — drives the speed-trainer
   *  step-up button (planTempoStepUp). Snapshot-retained so a langchange
   *  re-render recomputes against the played tempo, not a since-changed one. */
  tempoPct?: number;
  /** COPY of the attempt's judgement tally (never the live object — the next
   *  section start zeroes that in place). Drives the per-note breakdown; a
   *  langchange re-render re-derives the whole block from it. */
  judge?: JudgeTally | null;
  /** Headline numbers. Rendered from the snapshot (not written straight to the
   *  DOM at scoring time) so a langchange re-render restores them. */
  accPct?: number;
  bestCombo?: number;
  /** Wrong MIDI presses in the attempt (rhythm only; mic input never counts
   *  one). Each breaks the combo without being a MISS, so FULL COMBO needs
   *  this to be 0 as well as no miss. */
  extraPresses?: number;
  /** Accuracy this section had BEFORE the attempt — drives the NEW RECORD chip. */
  priorBestPct?: number;
  /** Strictness setting + input path in force for the run. Reported on the
   *  card because two attempts judged differently are not comparable, and the
   *  error chart resolves the run's judgement WINDOWS from these two — the
   *  windows are a pure function of (input path × strictness), so carrying them
   *  as a third snapshot field just meant a third thing to plumb and a
   *  hand-copied mic profile as its fallback. */
  judgeStrictness?: JudgeStrictness;
  judgeInputExact?: boolean;
  /** Minutes this attempt credited to today's practice bucket. The ONE fact a
   *  non-scored run (listen / guided) genuinely produces, and it was already
   *  being stored and never shown. Snapshot-retained like every other figure so
   *  a langchange re-render keeps it. */
  minutes?: number;
}

export interface ResultCardSection {
  id: string;
  nameKey: string;
  isBoss?: boolean;
}

export interface ResultCardSong {
  id: string;
  titleKey: string;
  sections: ResultCardSection[];
}

/** Per-song progress slice the module reads + writes. */
export interface ResultCardSongProgress {
  sections: Record<string, SectionProgressLike | undefined>;
  history: Record<
    string,
    Array<{
      d: number;
      a: number;
      t: number;
      s: number;
      tempoPct?: number;
      /** Judgement strictness the attempt was played under. Recorded because
       *  the growth chart plots attempts against each other and a run judged
       *  `strict` is not comparable to one judged `easy` — the same reason the
       *  tempo is already recorded. Absent on pre-2026-07-25 entries. */
      judge?: JudgeStrictness;
    }>
  >;
}

/** Tier shape returned by PianoCore.resolveResultTier. */
export interface ResultTier {
  titleKey: string;
  msgKey: string;
}

/** Unlocks bag returned by PianoCore.computeUnlocks. */
/** The slice of a section's saved progress this module touches. */
export interface SectionProgressLike {
  stars: number;
  bestPct: number;
  bestCombo?: number;
  unlockedTempos?: Record<string, boolean>;
}

export interface UnlocksResult {
  unlockedTempo: number | null;
  streakDays: number | null;
}

/** DOM elements the module touches. */
export interface ResultCardDom {
  sectionResult: HTMLElement;
  resTitle: HTMLElement;
  resSectionName: HTMLElement;
  resStars: HTMLElement;
  resAcc: HTMLElement;
  resTiming: HTMLElement;
  resDuration: HTMLElement;
  resDurationRow: HTMLElement | null;
  resCombo: HTMLElement;
  /** 誤打の事実行（rhythm のみ・0 は非表示）。optional — 旧 DOM 互換。 */
  resExtraRow?: HTMLElement | null;
  resExtra?: HTMLElement | null;
  resMsg: HTMLElement;
  // Per-note judgement breakdown. All optional so partial-DOM tests and older
  // shells degrade to "no breakdown" rather than throwing.
  resJudge?: HTMLElement | null;
  /** Milestone chips (FULL COMBO / ALL PERFECT / NEW RECORD). */
  resBadges?: HTMLElement | null;
  /** Disclosure for the deviation analysis. REQUIRED-nullable on purpose: an
   *  optional field plus `?.` is how a control ships dead (see
   *  dom-wiring.test.ts). */
  resDetails: HTMLElement | null;
  resDetailsToggle: HTMLElement | null;
  resJudgeTitle?: HTMLElement | null;
  resJudgeBar?: HTMLElement | null;
  resJudgeRows?: HTMLElement | null;
  resJudgeErrorChart?: HTMLCanvasElement | null;
  resJudgeSpread?: HTMLElement | null;
  resJudgeTendency?: HTMLElement | null;
  resJudgeHoldTitle?: HTMLElement | null;
  resJudgeHoldRows?: HTMLElement | null;
  resJudgeHold?: HTMLElement | null;
  resJudgeCond?: HTMLElement | null;
  /** Knowledge-of-Performance coaching line (strength + next step). Optional
   *  so partial-DOM tests and older shells degrade gracefully. */
  resFocus?: HTMLElement | null;
  resUnlock: HTMLElement;
  // Self-assessment (SRL reflection) — all optional so the card still renders
  // if the block is absent.
  resSelfAssess?: HTMLElement | null;
  resFeelTricky?: HTMLElement | null;
  resFeelOk?: HTMLElement | null;
  resFeelGreat?: HTMLElement | null;
  resFeelResult?: HTMLElement | null;
  resHistoryWrap: HTMLElement | null;
  resHistoryChart: HTMLCanvasElement;
  resNext: HTMLElement;
  resStretch: HTMLElement | null;
  resTryPlay: HTMLElement | null;
  /** Fact line for a non-scored run (listen / guided). Required-nullable, not
   *  optional: a shipped control marked `?:` is one the compiler stops asking
   *  about at the call site (see CLAUDE.md "silently dead controls"). */
  resNoScoreFacts: HTMLElement | null;
  /** "Retry with support" one-tap button (0-star scored runs). Optional so
   *  partial-DOM tests degrade gracefully. Click is wired in practice-flow;
   *  this module only sets label + dataset.strategy/tempo + visibility. */
  resRetrySlow?: HTMLElement | null;
  /** Speed-trainer "climb to the next tempo" one-tap button (shown on a
   *  cleared run below 100%). Click wired in practice-flow; this module sets
   *  label + dataset.tempo + visibility. Optional for partial-DOM tests. */
  resTempoShift?: HTMLElement | null;
}

export interface ResultCardDeps {
  dom: ResultCardDom;
  practice: ResultCardPracticeRef;
  /** Live current-song accessor (returns null between selections). */
  getCurrentSong(): ResultCardSong | null;
  /** Per-song progress accessor — fresh slice for each completion so
   *  star + unlock state writes go to the right place. */
  songProg(): ResultCardSongProgress;
  /** Static list of section IDs in playback order (e.g.
   *  `['a1', 'b', 'a2']`). Used for next-section gating. */
  sectionIds: string[];
  /** Stop Tone.Transport + dispose scheduled events. */
  stopPracticeAudio(): void;
  /** Release the screen wake lock. */
  releaseWakeLock(): void;
  /** Record a practice day for the streak counter. */
  recordPracticeDay(): void;
  /** Accumulate this attempt's practice time onto today's minutes bucket
   *  (shell computes elapsed + persists). Called once per completion, all
   *  modes — listening time is practice time too. Optional so older
   *  shells / partial tests degrade to no tracking. */
  recordPracticeMinutes?(): number | void;
  /** Persist progress to localStorage. */
  savePracticeProgress(): void;
  /** Compute the star count from accPct / timingPct / durPct
   *  (PianoCore.computeStars). */
  computeStars(accPct: number, timingPct: number, durPct: number | null): number;
  /** Resolve the result tier from a star count
   *  (PianoCore.resolveResultTier). */
  resolveResultTier(stars: number): ResultTier;
  /** Derive the per-note breakdown read-out from a tally
   *  (PianoCore.summarizeJudgements — pure). Required: the breakdown is a
   *  shipped surface, and making it optional bought nothing but a silent
   *  "no analysis" for any call site that forgot to wire it. */
  summarizeJudgements(tally: JudgeTally): JudgeSummary;
  /** Judgement conditions the finished run was played under — snapshotted so
   *  the card reports (and re-renders) the real conditions rather than the
   *  currently-active ones. */
  getJudgeStrictness(): JudgeStrictness;
  isExactInput(): boolean;
  /** Pick the Knowledge-of-Performance coaching for a scored run
   *  (PianoCore.pickSectionFocus). Returns null on ★3. */
  pickSectionFocus(
    accPct: number,
    timingPct: number,
    durPct: number | null,
    stars: number
  ): SectionFocus | null;
  /** Scaffold planner (PianoCore.planSectionScaffold) — drives the
   *  "retry with support" strategy on a 0-star run. Optional so older
   *  shells / partial tests degrade to no button. */
  planSectionScaffold?(history: ReadonlyArray<{ a: number; s: number }>): {
    show: boolean;
    depth: number;
    strategy: 'listen' | 'oneHand' | 'slowTempo';
  };
  /** Tempo tiers (PianoCore.TEMPO_TIERS, slowest first) + unlock check —
   *  used to resolve the slower-tempo retry target. Optional with
   *  planSectionScaffold. */
  tempoTiers?: readonly number[];
  /** Speed trainer (PianoCore.planTempoStepUp) — next tempo tier to offer on
   *  a cleared run, or null. Optional so partial-DOM tests degrade to no
   *  button. */
  planTempoStepUp?(currentTempoPct: number, stars: number): number | null;
  /** The same ladder downward (PianoCore.planTempoStepDown) — the tier to
   *  offer on a run that cleared but was messy (★1), or null. Optional for the
   *  same reason as the step up. */
  planTempoStepDown?(currentTempoPct: number, stars: number): number | null;
  /** A section's tempo ladder, defaulted (PianoCore.sectionTempoUnlocks). The
   *  ONE way this module reads unlock state — the map is optional on older
   *  saves, and every reader going through here is what keeps an
   *  `undefined[tier]` out of the call sites. */
  sectionTempoUnlocks(section: SectionProgressLike | undefined): Readonly<Record<string, boolean>>;
  /** Decide which unlocks fire (PianoCore.computeUnlocks — pure). */
  computeUnlocks(args: {
    stars: number;
    tempoPct: number;
    sectionId: string;
    unlockedTempos: Readonly<Record<string, boolean>>;
    streakCount: number;
  }): UnlocksResult;
  /** Particle/visual effects fired on star milestones. */
  effectGoldenBurst(): void;
  effectStarShower(count: number): void;
  effectFlowerBurst(): void;
  /** Milestone piano fanfare for a full-song clear (result screen only —
   *  same design rule as playStampCelebration: no gameplay SE). Optional so
   *  partial-DOM tests / older shells degrade to silence. */
  playSongClear?(): void;
  /** HiDPI canvas setup helper. */
  /** null when the browser refuses a 2D context; callers skip the drawing. */
  setupHiDPICanvas(
    canvas: HTMLCanvasElement,
    w: number,
    h: number
  ): CanvasRenderingContext2D | null;
  /** [0..1] clamp helper (PianoCore.clamp01). */
  clamp01(v: number): number;
  /** i18n translator. */
  t(key: string, vars?: Record<string, string | number>): string;
  /** When true, completePracticeSection writes a [DIAG-FULLSONG]
   *  line on the listen+fullSong path so we can spot whether the
   *  fullSongMode flag is being reset (or persisted into the next
   *  selectSong). Production: false. */
  remoteLogEnabled?: boolean;
  /** Optional hook fired once per attempt after progress is persisted.
   *  Shell uses it to evaluate stamps + paint meta-progression UI. */
  onSectionAttemptDone?: (input: AttemptCompletionInput) => readonly string[];
  /** Optional: returns a song ID *other than the current one* the kid
   *  could try next, for the result-card's "Stretch piece" button.
   *  Returns null when no candidate. Shell wires from journal-modal's
   *  pickNearCompletion across the library. */
  getStretchSongId?: () => string | null;
}

export interface AttemptCompletionInput {
  /** The song id whose progress was just written. */
  songId: string;
  /** Section id within that song. */
  sectionId: string;
  /** Final star count awarded this attempt (0–3). */
  stars: number;
  /** Hit percentage 0–100. */
  accPct: number;
  /** Tempo tier used (60/75/90/100). */
  tempoPct: number;
  /** Mid-section best combo run (sectionBestCombo). */
  sectionBestCombo: number;
  /** True for listen-mode attempts — completion stamps gate on this. */
  isListenMode: boolean;
  /** Stars THIS section had before this attempt landed. */
  priorStars: number;
  /** bestPct THIS section had before this attempt landed. */
  priorBestPct: number;
}

export interface ResultCard {
  /** Re-paint the result modal from the cached snapshot. Idempotent —
   *  safe to call from langchange. No-ops when there's no snapshot yet. */
  renderResultCard(): void;
  /** Section-complete handler — called from the practice-tick after the
   *  600ms grace timer. Idempotent on the audio-stop path; the caller
   *  guarantees `practice.enabled` was true when scheduled. */
  completePracticeSection(): void;
}
