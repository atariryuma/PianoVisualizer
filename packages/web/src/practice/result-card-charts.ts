// The two canvases on the result card: the timing-error distribution and the
// growth chart. Pure drawing from the numbers handed in — no practice state.

import { clamp, drawJudgeScale } from '@piano/core';
import type { JudgeProfile, JudgeSummary } from '@piano/core';
import type { ResultCardDeps } from './result-card-types';

/**
 * Hit-error distribution: the tier bands of the profile the run was played
 * under, with the mean offset marked and a ±1σ span around it.
 *
 * This is where DIRECTION is reported. The tiers deliberately carry only
 * quality (see @piano/core's judgement notes), and a per-note early/late
 * indicator is a form worth avoiding in a shipping app — Konami holds a patent
 * on fast/slow indicators, which DJMAX removed its own implementation over.
 * A distribution is also simply more informative: bias (where the mean sits),
 * consistency (how wide the span is) and the standard the run was judged
 * against are all readable at once.
 *
 * Exported so tests can drive it without going through completePracticeSection.
 */
export function drawErrorDistribution(
  deps: Pick<ResultCardDeps, 'setupHiDPICanvas' | 't'>,
  canvas: HTMLCanvasElement,
  sum: JudgeSummary,
  p: JudgeProfile
): void {
  const w = Math.max(200, Math.round(canvas.clientWidth) || 280);
  const h = 46;
  const c = deps.setupHiDPICanvas(canvas, w, h);
  if (!c) return;
  c.clearRect(0, 0, w, h);
  if (!(p.goodMs > 0)) return;

  const padX = 10;
  const barH = 12;
  const cx = w / 2;
  const barY = 14;
  const halfW = (w - padX * 2) / 2;
  // Tier bands + centre reference, from the same drawer the lane's live
  // hit-error bar uses — this chart and that bar are the same scale at two
  // sizes, and they only teach one window if they look identical.
  const pxPerMs = drawJudgeScale(c, p, cx, barY, halfW, barH);

  if (sum.meanDtMs != null) {
    const atMs = (ms: number): number => cx + clamp(ms * pxPerMs, -halfW, halfW);
    // ±1σ span: how spread the presses were, around where they centred.
    if (sum.stdevMs != null && sum.stdevMs > 0) {
      const lo = atMs(sum.meanDtMs - sum.stdevMs);
      const hi = atMs(sum.meanDtMs + sum.stdevMs);
      c.fillStyle = 'rgba(255, 226, 122, 0.35)';
      c.fillRect(lo, barY + 1, Math.max(1, hi - lo), barH - 2);
    }
    const mx = atMs(sum.meanDtMs);
    c.fillStyle = '#ffe27a';
    c.fillRect(mx - 1.5, barY - 4, 3, barH + 8);
  }

  // Scale ends + the centre label, so the numbers on the bar are readable.
  c.font = '9px sans-serif';
  c.textBaseline = 'top';
  c.fillStyle = 'rgba(255,255,255,0.45)';
  c.textAlign = 'left';
  c.fillText('−' + Math.round(p.goodMs) + 'ms', padX, barY + barH + 4);
  c.textAlign = 'right';
  c.fillText('+' + Math.round(p.goodMs) + 'ms', w - padX, barY + barH + 4);
  c.textAlign = 'center';
  c.fillStyle = 'rgba(255,255,255,0.6)';
  c.fillText(deps.t('judgeOnBeat'), cx, barY + barH + 4);
  c.textBaseline = 'alphabetic';
}

/** Growth chart — two trend lines over the last 8 attempts: accuracy (gold,
 *  primary, with 3-star halos) and timing (cyan). Caption is a growth-framed,
 *  self-referenced trajectory (best-yet / up-since-first / keep-going) — never
 *  a loss-frame. Exported so tests can call it directly without going through
 *  the whole completePracticeSection flow. */
export function drawHistoryChart(
  deps: Pick<ResultCardDeps, 'setupHiDPICanvas' | 'clamp01' | 't'>,
  canvas: HTMLCanvasElement,
  history: Array<{ d: number; a: number; t: number; s: number }>
): void {
  // 幅はカード内容幅に追従（CSS が width:100% で伸ばす → clientWidth を実測）。
  // 端末で 260〜324px 程度に収まり、iPad で余白に埋もれず、狭い iPhone でも
  // はみ出さない。レイアウト前（clientWidth=0）や happy-dom は 280 に退避。
  // 高さは 80→104 に増やし、高得点(90〜100%)帯でも折れ線が潰れず読める
  // （0〜100% 固定軸は"正直さ"のため維持 — 自動スケールで小差を誇張しない）。
  const w = Math.max(240, Math.round(canvas.clientWidth) || 280);
  const h = 104;
  const c = deps.setupHiDPICanvas(canvas, w, h);
  if (!c) return;
  c.clearRect(0, 0, w, h);
  if (!history || history.length < 2) return;

  // 30, not 22: the axis labels are right-aligned at `padX - 4`, and "100%" at
  // 9 px needs ~26 px, so the leading digit was being clipped off the canvas
  // (it rendered as "00%").
  const padX = 30;
  const padTop = 12;
  const padBottom = 18;
  const innerW = w - padX * 2;
  const innerH = h - padTop - padBottom;
  const n = history.length;

  // Grid (0/50/100%)
  c.strokeStyle = 'rgba(255,255,255,0.08)';
  c.lineWidth = 1;
  for (let lvl = 0; lvl <= 2; lvl++) {
    const y = padTop + (lvl / 2) * innerH;
    c.beginPath();
    c.moveTo(padX, y);
    c.lineTo(padX + innerW, y);
    c.stroke();
  }

  c.fillStyle = 'rgba(255,255,255,0.35)';
  c.font = '9px sans-serif';
  c.textAlign = 'right';
  c.textBaseline = 'middle';
  c.fillText('100%', padX - 4, padTop);
  c.fillText('50', padX - 4, padTop + innerH / 2);
  c.fillText('0', padX - 4, padTop + innerH);

  const xAt = (i: number): number => (n === 1 ? padX + innerW / 2 : padX + (i / (n - 1)) * innerW);
  const yAt = (v: number): number => padTop + innerH * (1 - deps.clamp01(v / 100));

  // Timing trend (cyan) — drawn first so the primary accuracy line sits on
  // top. Same 0–100% axis, so both share yAt().
  c.strokeStyle = 'rgba(120, 210, 255, 0.7)';
  c.lineWidth = 1.6;
  c.beginPath();
  for (let i = 0; i < n; i++) {
    const x = xAt(i);
    const y = yAt(history[i].t);
    if (i === 0) c.moveTo(x, y);
    else c.lineTo(x, y);
  }
  c.stroke();
  for (let i = 0; i < n; i++) {
    c.beginPath();
    c.arc(xAt(i), yAt(history[i].t), 2.4, 0, Math.PI * 2);
    c.fillStyle = '#78d2ff';
    c.fill();
  }

  // Accuracy trend (gold) — primary line, with a halo on 3-star clears.
  c.strokeStyle = 'rgba(255, 215, 0, 0.85)';
  c.lineWidth = 2;
  c.beginPath();
  for (let i = 0; i < n; i++) {
    const x = xAt(i);
    const y = yAt(history[i].a);
    if (i === 0) c.moveTo(x, y);
    else c.lineTo(x, y);
  }
  c.stroke();
  for (let i = 0; i < n; i++) {
    const x = xAt(i);
    const y = yAt(history[i].a);
    c.beginPath();
    c.arc(x, y, 3.2, 0, Math.PI * 2);
    c.fillStyle = '#ffd700';
    c.fill();
    if (history[i].s >= 3) {
      c.strokeStyle = 'rgba(255, 220, 80, 0.9)';
      c.lineWidth = 1.5;
      c.beginPath();
      c.arc(x, y, 6, 0, Math.PI * 2);
      c.stroke();
    }
  }

  // Endpoint value labels, colour-keyed to each line (doubles as a legend
  // cue). Nudge the timing label off the accuracy one when the two endpoints
  // are close so they don't overprint.
  const last = history[n - 1];
  const lastX = xAt(n - 1);
  const accY = yAt(last.a);
  const timeY = yAt(last.t);
  c.textAlign = 'right';
  c.textBaseline = 'alphabetic';
  const accOffsetY = accY < padTop + 16 ? 14 : -6;
  c.fillStyle = '#ffe27a';
  c.font = 'bold 11px sans-serif';
  c.fillText(last.a + '%', lastX - 5, accY + accOffsetY);
  const close = Math.abs(accY - timeY) < 12;
  const timeOffsetY = close ? (accOffsetY < 0 ? 14 : -6) : timeY < padTop + 14 ? 13 : -5;
  c.fillStyle = '#9fdcff';
  c.font = 'bold 10px sans-serif';
  c.fillText(last.t + '%', lastX - 5, timeY + timeOffsetY);

  // Growth-framed trajectory caption — self-referenced to the kid's own past,
  // never a loss-frame (banned-list): new personal best > gain-since-first >
  // neutral encouragement. There is no "you went down" branch by design.
  const first = history[0];
  let bestPrev = 0;
  for (let i = 0; i < n - 1; i++) bestPrev = Math.max(bestPrev, history[i].a);
  let txt: string;
  let col: string;
  if (last.a > bestPrev) {
    txt = deps.t('trendBestYet');
    col = '#ffd86a';
  } else if (last.a > first.a) {
    txt = deps.t('trendUpFmt', { v: last.a - first.a });
    col = '#7eff8a';
  } else {
    txt = deps.t('trendKeepGoing');
    col = 'rgba(255,255,255,0.6)';
  }
  c.textAlign = 'left';
  c.fillStyle = col;
  c.font = 'bold 11px sans-serif';
  c.fillText(txt, padX, h - 4);

  // Legend (bottom-right): gold = accuracy, cyan = timing. Fixed offsets so we
  // never call measureText (the happy-dom test ctx doesn't implement it).
  const legY = h - 7;
  const accDotX = padX + innerW - 96;
  const timeDotX = padX + innerW - 44;
  c.font = '9px sans-serif';
  c.textAlign = 'left';
  c.textBaseline = 'middle';
  c.fillStyle = '#ffd700';
  c.beginPath();
  c.arc(accDotX, legY, 2.5, 0, Math.PI * 2);
  c.fill();
  c.fillStyle = 'rgba(255,255,255,0.6)';
  c.fillText(deps.t('legendAccuracy'), accDotX + 5, legY);
  c.fillStyle = '#78d2ff';
  c.beginPath();
  c.arc(timeDotX, legY, 2.5, 0, Math.PI * 2);
  c.fill();
  c.fillStyle = 'rgba(255,255,255,0.6)';
  c.fillText(deps.t('legendTiming'), timeDotX + 5, legY);
}
