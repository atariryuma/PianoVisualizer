// The per-note judgement breakdown on the result card: the stacked tier bar,
// the counts, the timing-error chart behind the "details" disclosure, the
// lean / spread lines and the note-length half.
//
// Rhythm runs only. Split out of result-card.ts, which decides WHEN a
// breakdown is shown; this module owns how it is painted and the disclosure's
// open / closed state.

import {
  LENGTH_TIER_STYLE,
  TIMING_TIER_ORDER,
  TIMING_TIER_STYLE,
  resolveJudgeProfile,
} from '@piano/core';
import type { JudgeProfile, JudgeSummary } from '@piano/core';
import type { ResultCardDeps, ResultSnapshot } from './result-card-types';
import { drawErrorDistribution } from './result-card-charts';

export type ResultJudgeViewDeps = Pick<
  ResultCardDeps,
  'dom' | 't' | 'summarizeJudgements' | 'setupHiDPICanvas' | 'practice'
>;

export interface ResultJudgeView {
  /** Paint the breakdown for a finished run, or hide it when the run was not
   *  judged (listen / guided / nothing pressed). */
  render(r: ResultSnapshot): void;
  /** Hide the block and its disclosure. */
  clear(): void;
}

export function createResultJudgeView(deps: ResultJudgeViewDeps): ResultJudgeView {
  // ── Per-note judgement breakdown ──
  // Labels and colours come from the shared judgement vocabulary
  // (@piano/core TIMING_TIER_STYLE / LENGTH_TIER_STYLE), which the live chips
  // and the lane's running panel also read. The same verdict must look the same
  // wherever it is reported, or the result reads as a different system from the
  // one the player was just using — and three hand-copied tables cannot hold
  // that. `key` maps the tier onto its JudgeTally field.
  const JUDGE_TIERS = TIMING_TIER_ORDER.map((grade) => ({
    key: grade,
    ...TIMING_TIER_STYLE[grade],
  }));

  const HOLD_TIERS = (['good', 'short', 'long'] as const).map((grade) => ({
    key: ('hold' + grade[0].toUpperCase() + grade.slice(1)) as
      | 'holdGood'
      | 'holdShort'
      | 'holdLong',
    ...LENGTH_TIER_STYLE[grade],
  }));

  /** `PERFECT 24  GREAT 8  …` — one span per tier, dimmed at zero so the
   *  full scale stays visible instead of the row changing shape per run. */
  const paintJudgeRows = (
    host: HTMLElement,
    tiers: ReadonlyArray<{ key: string; label: string; color: string }>,
    counts: Record<string, number>
  ): void => {
    host.textContent = '';
    for (const tier of tiers) {
      const n = counts[tier.key] ?? 0;
      const wrap = document.createElement('span');
      if (n === 0) wrap.className = 'is-zero';
      wrap.style.color = tier.color;
      const label = document.createElement('i');
      label.style.fontStyle = 'normal';
      label.textContent = tier.label;
      const val = document.createElement('b');
      val.textContent = String(n);
      wrap.append(label, val);
      host.appendChild(wrap);
    }
  };

  /** Proportional stacked bar over the same tiers. */
  const paintJudgeBar = (host: HTMLElement, counts: Record<string, number>): void => {
    host.textContent = '';
    let total = 0;
    for (const tier of JUDGE_TIERS) total += counts[tier.key] ?? 0;
    if (total <= 0) return;
    for (const tier of JUDGE_TIERS) {
      const n = counts[tier.key] ?? 0;
      if (n <= 0) continue;
      const seg = document.createElement('span');
      seg.style.width = ((n / total) * 100).toFixed(2) + '%';
      seg.style.background = tier.color;
      host.appendChild(seg);
    }
  };

  // ── Analysis disclosure ──
  /** The judgement windows a finished run was played under. Derived, not
   *  stored: the windows are exactly `resolveJudgeProfile(inputPath,
   *  strictness)`, both of which the snapshot already carries. */
  const judgeProfileOf = (r: ResultSnapshot): JudgeProfile =>
    resolveJudgeProfile(r.judgeInputExact ?? false, r.judgeStrictness ?? 'normal');

  // Open/closed is remembered for the SESSION (a module-level flag, not
  // persisted): someone who wants the numbers usually wants them on the next
  // attempt too, but it should not become a permanent wall of text for a child
  // who opened it once out of curiosity.
  let detailsOpen = false;

  const paintDetailsToggle = (): void => {
    const btn = deps.dom.resDetailsToggle;
    const body = deps.dom.resDetails;
    if (!btn || !body) return;
    body.hidden = !detailsOpen;
    btn.setAttribute('aria-expanded', detailsOpen ? 'true' : 'false');
    btn.textContent = deps.t(detailsOpen ? 'resDetailsHide' : 'resDetailsShow');
  };

  /** Paint the error chart. Only meaningful while the disclosure is OPEN: the
   *  chart measures `clientWidth`, which is 0 inside a `hidden` container, so a
   *  paint while collapsed both reallocates the backing store and lays out
   *  against a wrong fallback width. `renderJudge` therefore skips it when
   *  closed and this is the single place that draws it. */
  const paintErrorChart = (r: ResultSnapshot | null | undefined, sum?: JudgeSummary): void => {
    const canvas = deps.dom.resJudgeErrorChart;
    const tally = r?.judge;
    if (!detailsOpen || !canvas || !r || !tally) return;
    // `sum` is passed in by renderJudge, which has already computed it for the
    // prose — summarizing the same tally twice per render was free to avoid.
    drawErrorDistribution(deps, canvas, sum ?? deps.summarizeJudgements(tally), judgeProfileOf(r));
  };

  deps.dom.resDetailsToggle?.addEventListener('click', () => {
    detailsOpen = !detailsOpen;
    paintDetailsToggle();
    paintErrorChart(deps.practice._lastResult);
  });

  /** Hide the whole block. Called for listen / guided / un-judged runs so a
   *  stale breakdown from the previous attempt can never linger. */
  const clearJudge = (): void => {
    if (deps.dom.resJudge) deps.dom.resJudge.style.display = 'none';
    // No analysis to disclose on a listen/guided/un-judged run — hide the
    // toggle too rather than offering an empty panel.
    if (deps.dom.resDetailsToggle) deps.dom.resDetailsToggle.style.display = 'none';
    if (deps.dom.resDetails) deps.dom.resDetails.hidden = true;
  };

  /**
   * Paint the breakdown from the snapshot's tally: stacked bar, per-tier
   * counts, mean absolute deviation ("how tight"), lean direction + the one
   * adjustment it implies, then the same for note-length holds.
   *
   * Rhythm only. Guided marks every press `perfect` by design (its clock
   * waits for the kid), so a breakdown there would claim a timing quality
   * that was never measured.
   */
  const renderJudge = (r: ResultSnapshot): void => {
    const host = deps.dom.resJudge;
    if (!host) return;
    const tally = r.judge;
    if (r.mode !== 'rhythm' || !tally) {
      clearJudge();
      return;
    }
    const sum = deps.summarizeJudgements(tally);
    if (sum.judged <= 0) {
      clearJudge();
      return;
    }
    host.style.display = '';
    if (deps.dom.resDetailsToggle) deps.dom.resDetailsToggle.style.display = '';
    const counts = tally as unknown as Record<string, number>;

    if (deps.dom.resJudgeTitle) deps.dom.resJudgeTitle.textContent = deps.t('judgeTitle');
    // The disclosure keeps whatever state the player left it in.
    paintDetailsToggle();
    if (deps.dom.resJudgeBar) paintJudgeBar(deps.dom.resJudgeBar, counts);
    if (deps.dom.resJudgeRows) paintJudgeRows(deps.dom.resJudgeRows, JUDGE_TIERS, counts);

    // The error DISTRIBUTION — where direction lives now that the tiers carry
    // only quality. Chart first (bias + spread at a glance over the tier
    // bands), then the two numbers the genre quotes: mean absolute error and
    // the standard deviation (osu!'s unstable rate).
    paintErrorChart(r, sum);
    // Consistency only. The BIAS is stated once, in the tendency line below —
    // printing a mean-absolute figure here as well put two adjacent lines in
    // apparent contradiction (57 ms vs +39 ms, both reading as "the average").
    if (deps.dom.resJudgeSpread) {
      deps.dom.resJudgeSpread.textContent =
        sum.stdevMs != null ? deps.t('judgeSpreadFmt', { s: Math.round(sum.stdevMs) }) : '';
    }
    // "Which way" — the actionable half. Three outcomes, in priority order:
    //   1. The lean looks like a SETUP problem (big + almost every press off
    //      the same way) → point at note speed, then the audio offset, in
    //      beatmania's own documented order. Coaching "press sooner" here
    //      would be asking the player to compensate for our configuration.
    //   2. A genuine lean → name the direction + the adjustment.
    //   3. Even → a positive line of its own (not a fallback).
    if (deps.dom.resJudgeTendency) {
      const lean = sum.meanDtMs != null ? Math.abs(Math.round(sum.meanDtMs)) : 0;
      deps.dom.resJudgeTendency.textContent = sum.looksLikeSetupIssue
        ? deps.t('judgeSetupSuspectFmt', { v: lean })
        : sum.tendency === 'late'
          ? deps.t('judgeTendencyLateFmt', { v: lean })
          : sum.tendency === 'early'
            ? deps.t('judgeTendencyEarlyFmt', { v: lean })
            : sum.meanDtMs != null
              ? deps.t('judgeTendencyEven')
              : '';
    }

    // Note-length half. Only when releases were actually scored (mic-only
    // practice has no note-off, so there is nothing to report).
    const hasHolds = sum.holds > 0;
    if (deps.dom.resJudgeHoldTitle) {
      deps.dom.resJudgeHoldTitle.textContent = hasHolds ? deps.t('judgeHoldTitle') : '';
      deps.dom.resJudgeHoldTitle.style.display = hasHolds ? '' : 'none';
    }
    if (deps.dom.resJudgeHoldRows) {
      if (hasHolds) paintJudgeRows(deps.dom.resJudgeHoldRows, HOLD_TIERS, counts);
      else deps.dom.resJudgeHoldRows.textContent = '';
    }
    if (deps.dom.resJudgeHold) {
      deps.dom.resJudgeHold.textContent =
        sum.holdTendency === 'short'
          ? deps.t('judgeHoldShort')
          : sum.holdTendency === 'long'
            ? deps.t('judgeHoldLong')
            : '';
    }

    // Conditions the run was judged under. Records are meaningless without
    // them — two attempts at different strictness, or one on mic and one on a
    // keyboard, are not comparable. osu! shows the beatmap's OD for the same
    // reason; beatmania surfaces the chart's judge windows.
    if (deps.dom.resJudgeCond) {
      deps.dom.resJudgeCond.textContent = r.judgeStrictness
        ? deps.t('judgeCondFmt', {
            j: deps.t(
              r.judgeStrictness === 'easy'
                ? 'judgeEasy'
                : r.judgeStrictness === 'strict'
                  ? 'judgeStrict'
                  : 'judgeNormal'
            ),
            i: deps.t(r.judgeInputExact ? 'judgeInputMidi' : 'judgeInputMic'),
          })
        : '';
    }
  };

  return { render: renderJudge, clear: clearJudge };
}
