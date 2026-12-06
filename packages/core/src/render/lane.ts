// Practice lane renderer — falling-notes lane, hit window band, current-note
// indicator, boss flair, and count-in countdown.
//
// Pure: takes ctx + view (practice slice) + timing + opts. No globals, no DOM
// reads, no CONFIG/THEMES dependency. The caller resolves osmdVisible,
// kbReserve, i18n labels, and the per-note color callback before invoking.
//
// `view.laneDrawFromIdx` is an amortized cursor — the draw call mutates it
// forward as notes scroll past so subsequent frames don't re-scan the prefix.

// The judgement types come from state/ rather than being re-declared
// structurally here: the lane DRAWS the judgement contract, so if a boundary
// field is ever renamed the lane must fail to compile, not silently mis-draw.
// (render/keyboard.ts already imports `Hand` from state for the same reason.)
import {
  forEachJudgeError,
  judgeHits,
  TIMING_TIER_ORDER,
  TIMING_TIER_STYLE,
} from '../state/practice-state';
import type { JudgeErrorRing, JudgeProfile, JudgeTally } from '../state/practice-state';
import { clamp } from '../util/format';

// Module-scope gradient cache. The lane's L/R fills + center divider share
// the same vertical extent every frame and only change on resize / score
// panel toggle, but the previous code re-allocated all three CanvasGradient
// objects 60×/s. Cache keyed by the dimension triple; ctx is also captured
// because gradients are bound to a specific 2D context.
let _laneGradCtx: CanvasRenderingContext2D | null = null;
let _laneGradTop = -1;
let _laneGradHeight = -1;
let _laneGradHitLine = -1;
let _lhGradCached: CanvasGradient | null = null;
let _rhGradCached: CanvasGradient | null = null;
let _divGradCached: CanvasGradient | null = null;

// タイルのグロスハイライト用・正規化グラデーション（(0,0)→(0,1) の1本を
// ctx 単位でキャッシュ）。以前はタイルごと毎フレーム createLinearGradient
// していた（最大 25 タイル × 60fps ≈ 1500個/秒の短命アロケーション）。
// fill 時に translate/scale で実寸へ引き伸ばす — パスは変換前に記録される
// ため角丸形状は歪まず、グラデーションだけが CTM を通って伸びる。見た目は
// 従来（tileY→tileY+noteH*0.55 の白 0.35→0）と同一。
let _glossGradCtx: CanvasRenderingContext2D | null = null;
let _glossGradCached: CanvasGradient | null = null;

// The two lane backgrounds as stacked solid bands instead of gradients
// (`flatFills`). A gradient fill makes a software rasterizer shade every pixel
// individually, and the two lanes cover most of the screen: measured without a
// GPU at 1920×1080 they were ~60 % of the practice frame, while solid fills of
// the same area cost a tenth of that. 24 steps of 1.25 % alpha each are not
// visible as steps. Same colours as the gradients above (canvas gradients
// interpolate straight RGBA, so the band midpoints are exact samples).
const LANE_BANDS = 24;
function bandColors(
  from: readonly [number, number, number, number],
  to: readonly [number, number, number, number]
): string[] {
  const out: string[] = [];
  for (let i = 0; i < LANE_BANDS; i++) {
    const t = (i + 0.5) / LANE_BANDS;
    const c = (k: 0 | 1 | 2) => Math.round(from[k] + (to[k] - from[k]) * t);
    const a = (from[3] + (to[3] - from[3]) * t).toFixed(4);
    out.push('rgba(' + c(0) + ', ' + c(1) + ', ' + c(2) + ', ' + a + ')');
  }
  return out;
}
const LH_BANDS = bandColors([40, 60, 130, 0.25], [60, 80, 150, 0.55]);
const RH_BANDS = bandColors([110, 50, 110, 0.25], [140, 60, 130, 0.55]);

function fillLaneBands(
  ctx: CanvasRenderingContext2D,
  padX: number,
  midX: number,
  halfW: number,
  laneTop: number,
  laneHeight: number
): void {
  // Band edges are snapped to device pixels: two translucent rects that share
  // a fractional edge both cover that pixel row partially, which shows as a
  // faint line. The backing store can be scaled below 1× (render-quality), so
  // the snap has to happen in device space.
  const scale = typeof ctx.getTransform === 'function' ? ctx.getTransform().d || 1 : 1;
  let y = Math.round(laneTop * scale) / scale;
  for (let i = 0; i < LANE_BANDS; i++) {
    const next = Math.round((laneTop + (laneHeight * (i + 1)) / LANE_BANDS) * scale) / scale;
    if (next > y) {
      ctx.fillStyle = LH_BANDS[i];
      ctx.fillRect(padX, y, halfW, next - y);
      ctx.fillStyle = RH_BANDS[i];
      ctx.fillRect(midX, y, halfW, next - y);
    }
    y = next;
  }
}

/** How long the tile "hit bloom" flourish plays after a correct press (ms).
 *  Short + soft — a satisfying pop that fits the app's calm feel, not a loud
 *  explosion. */
const HIT_BLOOM_MS = 380;

/**
 * Draw the moment-of-hit flourish centered on a just-struck tile: two soft,
 * phase-offset rings blooming outward (a water-ripple "爽快感") plus a quick
 * bright core flash, all additive so they read as light, not paint. Time-based
 * on `hitFxMs` so it animates smoothly regardless of the practice clock.
 */
function drawHitBloom(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  baseR: number,
  age: number,
  useShadow: boolean
): void {
  const p = age / HIT_BLOOM_MS; // 0 → 1
  ctx.save();
  ctx.globalCompositeOperation = 'lighter';
  if (useShadow) {
    ctx.shadowColor = 'rgba(160, 255, 210, 0.9)';
    ctx.shadowBlur = 14 * (1 - p);
  }
  for (let r = 0; r < 2; r++) {
    const rp = Math.min(1, p + r * 0.2); // trailing ring lags a touch
    const rad = baseR + rp * (baseR * 3 + 26);
    const a = (1 - rp) * (r === 0 ? 0.6 : 0.32);
    if (a <= 0) continue;
    ctx.strokeStyle = 'rgba(185, 255, 216, ' + a.toFixed(3) + ')';
    ctx.lineWidth = (1 - rp) * 2.4 + 0.6;
    ctx.beginPath();
    ctx.arc(cx, cy, rad, 0, Math.PI * 2);
    ctx.stroke();
  }
  // Bright core flash on the first third, fading fast — the "pop".
  const coreA = Math.max(0, 0.55 - p * 1.4);
  if (coreA > 0) {
    ctx.fillStyle = 'rgba(240, 255, 245, ' + coreA.toFixed(3) + ')';
    ctx.beginPath();
    ctx.arc(cx, cy, baseR * (1 - p * 0.5), 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.restore();
}

export interface LaneNoteView {
  /** Section-relative time in ms (already includes count-in offset). */
  timeMs: number;
  /** Note duration in ms. Drives the falling block height. */
  durMs: number;
  /** MIDI note number. */
  midi: number;
  /** Which hand the note belongs to. */
  hand: 'L' | 'R';
  /** Set true once the note has been judged a hit. Optional because
   *  source-stage notes (`song.notes`, the ExpandedNote pipeline) don't
   *  carry it; the lane reads it via truthiness which handles undefined. */
  hit?: boolean;
  /** Set true once the note has been judged missed. Same optional rationale
   *  as `hit`. */
  missed?: boolean;
  /** Hand-filter flag — true when one-hand practice hides the other hand. */
  _filtered?: boolean;
  /** Same-pitch + same-hand attacks merged into this note by the
   *  section-builder's cluster step. > 1 means the lane should render a
   *  `×N` badge + a tremolo chevron on the tile so a trill / tremolo /
   *  grace-burst reads as one event rather than overlapping tiles. */
  replayCount?: number;
  /** Wall-clock ms (`performance.now()`) the note was hit — set by the shell's
   *  scoring at the moment of a correct press. Drives a short "bloom" flourish
   *  on the tile so the hit MOMENT feels satisfying, independent of the practice
   *  clock (so it animates smoothly even when the guided clock freezes). Absent
   *  on un-hit notes and after the flash decays. */
  hitFxMs?: number;
}

export interface LaneViewState {
  /** Practice mode is engaged. The lane no-ops when false. */
  enabled: boolean;
  /** All notes in the current section, sorted ascending by `timeMs`. */
  sectionNotes: ReadonlyArray<LaneNoteView>;
  /** Per-hand MIDI range used to scale note x within each lane half. */
  handRanges: { lhMin: number; lhMax: number; rhMin: number; rhMax: number };
  /** Amortized cursor: notes before this index are off-screen and skipped.
   *  drawPracticeLane mutates this forward — pass the same object each frame. */
  laneDrawFromIdx: number;
  /** Index of the next note the player is expected to play (drives the ▼). */
  currentNoteIdx: number;
  /** Pre-resolved by caller: whether the current section is a boss section
   *  (drives the pulsing pink flair). Avoids dragging in the song schema. */
  isBoss: boolean;
}

export interface LaneTimings {
  /** Practice clock — parked during count-in, advances during play. Drives
   *  note positioning so notes hover at the hit line until count-in ends. */
  elapsedMs: number;
  /** Wall-clock elapsed since section start. Drives the count-in animation
   *  independently of the parked practice clock so 4→3→2→1→GO! always plays. */
  realElapsedMs: number;
  /** Wall-clock `performance.now()` (or test clock). Used for boss-flair pulse. */
  nowMs: number;
}

export interface LaneDrawOptions {
  screenW: number;
  screenH: number;
  /** OSMD score panel is showing — start the lane below it so notes aren't
   *  hidden behind the score (332 vs 50 px from top by default). */
  osmdVisible: boolean;
  /** Optional explicit pixel offset for the lane top edge, overriding the
   *  default (332 when osmdVisible, 50 otherwise). Set this when the OSMD
   *  strip is sized non-default (e.g. landscape phone media query) so the
   *  lane sits exactly under the score regardless of viewport shape. */
  laneTopOverride?: number;
  /** Highest y the hand-label chips may be centred on. The full-height lane
   *  starts above the practice top bar, and how far that bar reaches across
   *  depends on the screen: on a 12.9" iPad the labels sit clear of it, on an
   *  iPad mini it covers both. Omitted = lane top + 16 (the old position). */
  handLabelMinY?: number;
  /** Reserve at the bottom of the canvas (keyboard + safe area, or small
   *  padding when the keyboard is hidden). */
  kbReserve: number;
  /** How far ahead in time notes appear in the lane (px-per-ms scale). */
  laneLookaheadMs: number;
  /** Total count-in duration in ms (e.g. 4000 = 4 beats × 1s). */
  countInMs: number;
  /** カウントインのクリック数（computePracticeTimings.beats）。省略時 4
   *  （旧挙動互換）。カウントダウン数字はこの数から減っていく。 */
  countInBeats?: number;
  /** クリック 1 個分の間隔 ms。省略時 countInMs / countInBeats。 */
  countInClickMs?: number;
  /** GO（ダウンビート）の時刻 ms。弱起ではピックアップ長ぶん
   *  countInMs より後ろになる（可聴クリック列と同じアンカー）。
   *  省略時 countInMs（旧挙動互換）。 */
  countInGoMs?: number;
  /** Judgement boundaries of the ACTIVE input path (@piano/core JudgeProfile,
   *  symmetric). The drawn zones ARE the game's promise about when a press
   *  counts, so they must track the profile actually in force (MIDI and mic
   *  differ, and strictness scales both) rather than a captured constant —
   *  otherwise the lane shows one contract and the scoring applies another. */
  judgeProfile: JudgeProfile;
  /** Recent signed offsets for the hit-error bar. Pass the live ring — it is
   *  read, never written. Omit / null → no bar (guided / listen, where timing
   *  isn't graded). */
  errorRing?: JudgeErrorRing | null;
  /** Localized hand label, left lane. */
  laneLabelL: string;
  /** Localized hand label, right lane. */
  laneLabelR: string;
  /** Localized "GO!" text shown at the end of count-in. */
  countInGoLabel: string;
  /** midi → display name (e.g. "C4", "C", "ド"). */
  midiToPitchName: (midi: number) => string;
  /** midi → resting note color (used for un-hit, un-missed notes). */
  noteRestingColor: (midi: number) => string;
  /** Enable shadowBlur glow on tiles / hit line / count-in text. Wire from
   *  PERF_PROFILE.shadowBlur — low-tier iPads fall to software raster with
   *  per-tile shadows (up to 25 shadowed roundRects × 60fps), which was the
   *  single biggest practice-mode frame cost on iPad 10. Default true so
   *  older callers keep the glow. */
  useShadow?: boolean;
  /** Paint the lane backgrounds as solid bands instead of gradients — the
   *  cheap path for a device that is missing its frame budget (wire from the
   *  adaptive render quality). Default false: the gradients. */
  flatFills?: boolean;
  /** Beat grid for the lane: horizontal barlines (accent=true) + fainter
   *  beat lines, sorted ascending by timeMs (same clock as the notes —
   *  count-in offset + tempo scale baked in). The rhythm-game genre
   *  standard (Synthesia / Melodics): without it, "which beat is this
   *  note on" can't be read ahead. Omit / null → no grid drawn. */
  beatGrid?: ReadonlyArray<{ timeMs: number; accent: boolean }> | null;
  /** Current section combo (rhythm mode). ≥ COMBO_SHOW_MIN shows the live
   *  combo counter above the hit line — the genre-standard centred readout,
   *  kept gentle (no flames, no shame on break — it just fades). Pass
   *  0 / omit to hide (guided / listen). */
  sectionCombo?: number;
  /** Running judgement counts for this attempt (rhythm mode) — the live
   *  "how am I doing" panel every rhythm game has. Pass `practice.judge`
   *  (@piano/core JudgeTally) straight through: the same object every frame,
   *  and the accuracy is derived here with integer math, so the panel costs
   *  no per-frame allocation. Omit / null → nothing drawn (guided / listen,
   *  where there is no timing verdict to count).
   *
   *  Before this existed the lane showed a lone `×N` combo, which says
   *  nothing about accuracy, nothing about how clean the hits were, and
   *  disappears the moment it breaks — the player had no way to read their
   *  own state mid-run. */
  judge?: JudgeTally | null;
}

/** Combo counter appears from this streak length — short streaks stay
 *  quiet so the lane isn't busy on the very first notes. */
const COMBO_SHOW_MIN = 5;

/** Row pitch + panel geometry for the live judgement panel. Labels and colours
 *  come from the shared judgement vocabulary (`TIMING_TIER_STYLE`) — a verdict
 *  and its running total have to read as one language. */
const JUDGE_ROW_H = 13;
const JUDGE_LABEL_GAP = 34;
/** Dim a tier that hasn't happened yet rather than hiding it: the player can
 *  see what the tiers ARE before earning them. */
const JUDGE_ROW_ALPHA_ZERO = 0.4;
const JUDGE_ROW_ALPHA = 0.92;

/** Hit-error bar geometry. */
const ERROR_BAR_W = 190;
const ERROR_BAR_H = 7;

/**
 * Fill for the three judgement bands, OUTER → INNER (good, great, perfect).
 * Exported because the same scale is drawn on three surfaces — the lane's hit
 * zone, the live hit-error bar, and the result card's error distribution — and
 * they only teach one window if the colours and the tier order match. Three
 * hand-copied triples had already drifted to three different alpha sets.
 */
export const JUDGE_BAND_FILL: readonly [string, string, string] = Object.freeze([
  'rgba(255, 200, 230, 0.20)',
  'rgba(170, 255, 200, 0.17)',
  'rgba(170, 255, 200, 0.32)',
] as const);

/** Centre reference line for a judgement scale — "on the beat is here". */
const JUDGE_CENTRE_FILL = 'rgba(255, 255, 255, 0.78)';

/**
 * Draw a horizontal ±goodMs judgement scale: the three tier bands outer → inner
 * plus the centre reference. Shared by the lane's live hit-error bar and the
 * result card's error distribution, which are the same scale at two sizes.
 *
 * Returns the ms → px factor so the caller can place its own marks on the scale.
 */
export function drawJudgeScale(
  ctx: CanvasRenderingContext2D,
  profile: JudgeProfile,
  cx: number,
  top: number,
  halfW: number,
  h: number
): number {
  const pxPerMs = halfW / profile.goodMs;
  ctx.fillStyle = JUDGE_BAND_FILL[0];
  ctx.fillRect(cx - halfW, top, halfW * 2, h);
  const greatW = Math.min(profile.greatMs, profile.goodMs) * pxPerMs;
  ctx.fillStyle = JUDGE_BAND_FILL[1];
  ctx.fillRect(cx - greatW, top, greatW * 2, h);
  const perfectW = Math.min(profile.perfectMs, profile.goodMs) * pxPerMs;
  ctx.fillStyle = JUDGE_BAND_FILL[2];
  ctx.fillRect(cx - perfectW, top, perfectW * 2, h);
  ctx.fillStyle = JUDGE_CENTRE_FILL;
  ctx.fillRect(cx - 0.5, top - 4, 1, h + 8);
  return pxPerMs;
}

/**
 * Draw the hit-error bar: a centred scale spanning ±goodMs with the tier bands
 * marked, a centre line, and one fading tick per recent press.
 *
 * This is how DIRECTION is communicated — deliberately as a distribution
 * rather than as a per-note "early/late" label (see @piano/core's note on
 * JudgeErrorRing). A player reads three different things off it that no label
 * could carry at once: whether the cloud sits left or right of centre (bias),
 * how wide it is (consistency), and where the last press landed.
 *
 * Ticks fade by RECENCY INDEX, not wall-clock age, so the bar needs no
 * timestamps and behaves identically however the practice clock is running.
 */
function drawErrorBar(
  ctx: CanvasRenderingContext2D,
  ring: JudgeErrorRing,
  profile: JudgeProfile,
  cx: number,
  cy: number
): void {
  if (profile.goodMs <= 0) return;
  const halfW = ERROR_BAR_W / 2;
  const top = cy - ERROR_BAR_H / 2;

  ctx.save();
  const pxPerMsBar = drawJudgeScale(ctx, profile, cx, top, halfW, ERROR_BAR_H);

  // Recent presses, newest brightest. One fillStyle for the whole loop and
  // globalAlpha for the fade — building an `rgba(...)` string per tick meant up
  // to 32 string builds + CSS colour parses EVERY FRAME (~1,900/s), the same
  // per-frame churn the gradient caches at the top of this file removed.
  const maxAge = Math.max(1, ring.len - 1);
  ctx.fillStyle = 'rgb(255, 248, 220)';
  forEachJudgeError(ring, (dt, age) => {
    const x = cx + clamp(dt * pxPerMsBar, -halfW, halfW);
    ctx.globalAlpha = 0.9 * (1 - age / (maxAge + 1));
    ctx.fillRect(x - 1, top - 2, 2, ERROR_BAR_H + 4);
  });
  ctx.restore();
}

/**
 * Draw the live judgement panel: accuracy percentage over a per-tier count
 * column, top-right inside the lane. Right-aligned at fixed offsets (no
 * measureText) so the two columns line up at any digit count.
 */
function drawJudgePanel(
  ctx: CanvasRenderingContext2D,
  judge: JudgeTally,
  rightX: number,
  topY: number,
  useShadow: boolean
): void {
  const hits = judgeHits(judge);
  const judged = hits + judge.miss;
  const panelW = JUDGE_LABEL_GAP + 52;
  const panelH = 26 + TIMING_TIER_ORDER.length * JUDGE_ROW_H + 6;
  const panelX = rightX - panelW + 8;

  ctx.save();
  // Soft backing so the readout stays legible over falling tiles without
  // hiding them (notes this high in the lane are still seconds away).
  ctx.fillStyle = 'rgba(12, 8, 26, 0.42)';
  roundRect(ctx, panelX, topY - 6, panelW, panelH, 10);
  ctx.fill();

  ctx.textAlign = 'right';
  ctx.textBaseline = 'middle';
  ctx.shadowBlur = 0;

  // Accuracy — the headline. `--` until the first note is judged, so a run
  // never opens at a discouraging 0%.
  ctx.font = 'bold 17px "Hiragino Maru Gothic ProN", "Quicksand", sans-serif';
  ctx.fillStyle = 'rgba(255, 245, 220, 0.95)';
  if (useShadow) {
    ctx.shadowColor = 'rgba(255, 220, 130, 0.5)';
    ctx.shadowBlur = 6;
  }
  const accText = judged > 0 ? Math.round((hits / judged) * 100) + '%' : '--';
  ctx.fillText(accText, rightX, topY + 6);
  ctx.shadowBlur = 0;

  // Two passes over the tiers — all labels, then all counts — so `ctx.font`
  // (a CSS shorthand parse on every assignment) is set twice per frame instead
  // of once per row per column.
  const rowY = topY + 26;
  ctx.font = 'bold 9px "Hiragino Maru Gothic ProN", "Quicksand", sans-serif';
  for (let i = 0; i < TIMING_TIER_ORDER.length; i++) {
    const key = TIMING_TIER_ORDER[i];
    ctx.fillStyle = TIMING_TIER_STYLE[key].color;
    ctx.globalAlpha = judge[key] > 0 ? JUDGE_ROW_ALPHA : JUDGE_ROW_ALPHA_ZERO;
    ctx.fillText(TIMING_TIER_STYLE[key].label, rightX - JUDGE_LABEL_GAP, rowY + i * JUDGE_ROW_H);
  }
  ctx.font = 'bold 11px "Hiragino Maru Gothic ProN", "Quicksand", sans-serif';
  for (let i = 0; i < TIMING_TIER_ORDER.length; i++) {
    const key = TIMING_TIER_ORDER[i];
    ctx.fillStyle = TIMING_TIER_STYLE[key].color;
    ctx.globalAlpha = judge[key] > 0 ? JUDGE_ROW_ALPHA : JUDGE_ROW_ALPHA_ZERO;
    ctx.fillText(String(judge[key]), rightX, rowY + i * JUDGE_ROW_H);
  }
  ctx.globalAlpha = 1;
  ctx.textBaseline = 'alphabetic';
  ctx.restore();
}

// ── Pitch-name sprites ──────────────────────────────────────────────────
// Every tile carries its pitch name, including the far ones: a name that
// appears only just before the note must be played cannot be read ahead.
// Text per note per frame is the cost (CLAUDE.md "Load + render budget"), so
// the far tiles stamp a cached picture of the name with `drawImage` instead of
// shaping it again. One sprite per (name, size): a dozen names, five sizes.
const LABEL_FONT_FAMILY = '"Hiragino Maru Gothic ProN", "Quicksand", sans-serif';
const LABEL_COLOR = 'rgba(20, 10, 35, 0.92)';
/** Sprites are drawn at 3x so they stay sharp on a high-DPR canvas. */
const LABEL_SPRITE_SCALE = 3;
interface LabelSprite {
  img: CanvasImageSource;
  w: number;
  h: number;
}
const _labelSprites = new Map<string, LabelSprite | null>();

/** The pitch name as a picture, or null where no canvas can be made (tests,
 *  a non-browser host) — the caller then falls back to `fillText`. */
function getLabelSprite(text: string, px: number): LabelSprite | null {
  const key = px + '|' + text;
  const cached = _labelSprites.get(key);
  if (cached !== undefined) return cached;
  let sprite: LabelSprite | null = null;
  try {
    if (typeof document !== 'undefined') {
      const canvas = document.createElement('canvas');
      const font = 'bold ' + px + 'px ' + LABEL_FONT_FAMILY;
      const c0 = canvas.getContext('2d');
      if (c0) {
        c0.font = font;
        const w = Math.ceil(c0.measureText(text).width) + 2;
        const h = Math.ceil(px * 1.4);
        canvas.width = w * LABEL_SPRITE_SCALE;
        canvas.height = h * LABEL_SPRITE_SCALE;
        const c = canvas.getContext('2d');
        if (c && w > 2) {
          c.scale(LABEL_SPRITE_SCALE, LABEL_SPRITE_SCALE);
          c.font = font; // resizing a canvas resets its state
          c.fillStyle = LABEL_COLOR;
          c.textAlign = 'center';
          c.textBaseline = 'middle';
          c.fillText(text, w / 2, h / 2);
          sprite = { img: canvas, w, h };
        }
      }
    }
  } catch {
    sprite = null;
  }
  _labelSprites.set(key, sprite);
  return sprite;
}

/** At or below this lane width the top bar spans the screen (the stylesheet's
 *  phone breakpoint), so the judgement panel must clear it. */
export const JUDGE_PANEL_NARROW_W = 520;

/** Notes drawn with full detail (glow, gloss, hand letter): the ones nearest
 *  the hit line, which are the ones being read. Every note keeps its tile and
 *  its pitch name. */
export const LANE_DETAIL_NOTES = 25;
/** Upper bound on tiles per frame, detail or not — a guard against a
 *  pathological score, far above what a real passage puts on screen. */
export const LANE_MAX_NOTES = 240;

/**
 * Draw one frame of the practice lane. No-op when `view.enabled` is false.
 * Mutates `view.laneDrawFromIdx` forward as notes scroll off the bottom.
 */
export function drawPracticeLane(
  ctx: CanvasRenderingContext2D,
  view: LaneViewState,
  timing: LaneTimings,
  opts: LaneDrawOptions
): void {
  if (!view.enabled) return;

  const W = opts.screenW;
  const H = opts.screenH;
  const useShadow = opts.useShadow ?? true;

  const laneTop = opts.laneTopOverride ?? (opts.osmdVisible ? 332 : 50);
  const laneHeight = Math.max(280, H - laneTop - opts.kbReserve);
  const hitLineY = laneTop + laneHeight - 60;
  const pxPerMs = (laneHeight - 40) / opts.laneLookaheadMs;
  const padX = 24;
  const usableW = W - padX * 2;
  const halfW = usableW / 2;
  const midX = padX + halfW;

  ctx.save();
  ctx.globalAlpha = 1;
  ctx.globalCompositeOperation = 'source-over';
  ctx.shadowBlur = 0;
  ctx.shadowColor = 'transparent';

  // Lane backgrounds — vertical gradient so the bottom (hit zone) feels
  // grounded and the top fades into the score area.
  if (
    _laneGradCtx !== ctx ||
    _laneGradTop !== laneTop ||
    _laneGradHeight !== laneHeight ||
    _laneGradHitLine !== hitLineY
  ) {
    const lh = ctx.createLinearGradient(0, laneTop, 0, laneTop + laneHeight);
    lh.addColorStop(0, 'rgba(40, 60, 130, 0.25)');
    lh.addColorStop(1, 'rgba(60, 80, 150, 0.55)');
    const rh = ctx.createLinearGradient(0, laneTop, 0, laneTop + laneHeight);
    rh.addColorStop(0, 'rgba(110, 50, 110, 0.25)');
    rh.addColorStop(1, 'rgba(140, 60, 130, 0.55)');
    const div = ctx.createLinearGradient(0, laneTop, 0, hitLineY + 50);
    div.addColorStop(0, 'rgba(255, 255, 255, 0.04)');
    div.addColorStop(0.6, 'rgba(255, 255, 255, 0.28)');
    div.addColorStop(1, 'rgba(255, 255, 255, 0.4)');
    _lhGradCached = lh;
    _rhGradCached = rh;
    _divGradCached = div;
    _laneGradCtx = ctx;
    _laneGradTop = laneTop;
    _laneGradHeight = laneHeight;
    _laneGradHitLine = hitLineY;
  }
  if (opts.flatFills) {
    fillLaneBands(ctx, padX, midX, halfW, laneTop, laneHeight);
  } else {
    ctx.fillStyle = _lhGradCached!;
    ctx.fillRect(padX, laneTop, halfW, laneHeight);
    ctx.fillStyle = _rhGradCached!;
    ctx.fillRect(midX, laneTop, halfW, laneHeight);
  }

  // Outer outline: subtle, rounded.
  ctx.strokeStyle = 'rgba(255, 220, 230, 0.5)';
  ctx.lineWidth = 1.5;
  roundRect(ctx, padX, laneTop, usableW, laneHeight, 16);
  ctx.stroke();

  // Hand-label chips — pill-shaped, top-corner of each lane, always
  // visible so the kid can see at a glance which side is which.
  ctx.font = 'bold 11px -apple-system, sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  const handLabelY = Math.max(laneTop + 16, opts.handLabelMinY ?? 0);
  drawChip(
    ctx,
    padX + halfW / 2,
    handLabelY,
    opts.laneLabelL,
    'rgba(140, 180, 255, 0.95)',
    'rgba(40, 60, 130, 0.9)'
  );
  drawChip(
    ctx,
    midX + halfW / 2,
    handLabelY,
    opts.laneLabelR,
    'rgba(255, 180, 220, 0.95)',
    'rgba(110, 50, 110, 0.9)'
  );
  ctx.textBaseline = 'alphabetic';

  // Center divider — same cache as the lane backgrounds (all three
  // gradients invalidate on resize together).
  ctx.strokeStyle = _divGradCached!;
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.moveTo(midX, laneTop);
  ctx.lineTo(midX, hitLineY + 50);
  ctx.stroke();

  // Beat grid — horizontal barlines (bright-ish) + beat lines (faint), the
  // rhythm-game genre standard so "which beat is this note on" reads ahead.
  // Drawn under the hit-window band + notes. Events are sorted by timeMs;
  // early-continue / early-break keep the scan cheap even for full songs.
  const grid = opts.beatGrid;
  if (grid && grid.length > 0) {
    const gElapsed = timing.elapsedMs;
    const gMin = gElapsed - 40 / pxPerMs;
    const gMax = gElapsed + laneHeight / pxPerMs;
    const yTop = laneTop + 8;
    const yBot = laneTop + laneHeight - 4;
    let lastBeatLineY = Infinity; // 速いテンポで拍線が潰れないよう最小間隔を確保
    ctx.lineWidth = 1;
    for (let i = 0; i < grid.length; i++) {
      const ev = grid[i];
      if (ev.timeMs < gMin) continue;
      if (ev.timeMs > gMax) break;
      const y = hitLineY - (ev.timeMs - gElapsed) * pxPerMs;
      if (y < yTop || y > yBot) continue;
      if (!ev.accent) {
        if (lastBeatLineY - y < 18 && y < lastBeatLineY) continue; // too dense
        lastBeatLineY = y;
        ctx.strokeStyle = 'rgba(255, 255, 255, 0.05)';
        ctx.lineWidth = 1;
      } else {
        ctx.strokeStyle = 'rgba(255, 255, 255, 0.13)';
        ctx.lineWidth = 1.5;
      }
      ctx.beginPath();
      ctx.moveTo(padX + 4, y);
      ctx.lineTo(W - padX - 4, y);
      ctx.stroke();
    }
  }

  // Judgement bands, outer → inner, so all three tiers read at a glance:
  // pink = GOOD (in the window at all), soft green = GREAT, bright core =
  // PERFECT. Symmetric, because every published tap-note window in the genre
  // is (see @piano/core's judgement notes).
  const goodPx = opts.judgeProfile.goodMs * pxPerMs;
  const greatPx = opts.judgeProfile.greatMs * pxPerMs;
  const perfectPx = opts.judgeProfile.perfectMs * pxPerMs;
  ctx.fillStyle = JUDGE_BAND_FILL[0];
  ctx.fillRect(padX, hitLineY - goodPx, usableW, goodPx * 2);
  ctx.fillStyle = JUDGE_BAND_FILL[1];
  ctx.fillRect(padX, hitLineY - greatPx, usableW, greatPx * 2);
  ctx.fillStyle = JUDGE_BAND_FILL[2];
  ctx.fillRect(padX, hitLineY - perfectPx, usableW, perfectPx * 2);

  // Hit line — thick + glow so it reads over the score area
  ctx.save();
  ctx.shadowColor = 'rgba(255, 220, 230, 0.8)';
  ctx.shadowBlur = useShadow ? 8 : 0;
  ctx.strokeStyle = 'rgba(255, 240, 245, 0.95)';
  ctx.lineWidth = 4;
  ctx.beginPath();
  ctx.moveTo(padX, hitLineY);
  ctx.lineTo(W - padX, hitLineY);
  ctx.stroke();
  ctx.restore();
  const winPx = goodPx;

  const { lhMin, lhMax, rhMin, rhMax } = view.handRanges;
  const noteX = (n: LaneNoteView): number => {
    if (n.hand === 'L') {
      const r = (n.midi - lhMin) / (lhMax - lhMin);
      return padX + r * (halfW - 20) + 10;
    }
    const r = (n.midi - rhMin) / (rhMax - rhMin);
    return midX + r * (halfW - 20) + 10;
  };

  const elapsed = timing.elapsedMs;
  const notes = view.sectionNotes;
  const visibleMinTimeMs = elapsed - 80 / pxPerMs;
  const visibleMaxTimeMs = elapsed + laneHeight / pxPerMs;

  // Advance the cursor past notes that have scrolled off the bottom.
  while (
    view.laneDrawFromIdx < notes.length &&
    notes[view.laneDrawFromIdx].timeMs < visibleMinTimeMs
  ) {
    view.laneDrawFromIdx++;
  }

  // Every note in the visible window is drawn; only the DETAIL is capped.
  // The nearest LANE_DETAIL_NOTES get the full tile (glow, gloss, hand
  // letter). Notes further up are plain tiles — one fill and the pitch name,
  // stamped from a cached sprite (see getLabelSprite).
  //
  // This used to `break` after 25 notes. In a dense piece (a 16th-note run,
  // both hands) 25 notes is a fraction of a second, so the rest of the lane
  // was empty and a note appeared only just before it had to be played — the
  // opposite of what a falling-note lane is for. Text per note per frame is
  // what costs (see CLAUDE.md "Load + render budget"), so that is what the
  // far notes drop; they gain it as they come within reach.
  let drawnCount = 0;
  for (let i = view.laneDrawFromIdx; i < notes.length; i++) {
    if (drawnCount >= LANE_MAX_NOTES) break;
    const n = notes[i];
    if (n.timeMs > visibleMaxTimeMs) break;
    if (n._filtered) continue;
    drawnCount++;
    const detailed = drawnCount <= LANE_DETAIL_NOTES;
    const dy = (n.timeMs - elapsed) * pxPerMs;
    const y = hitLineY - dy;
    const x = noteX(n);
    const noteH = Math.max(14, n.durMs * pxPerMs * 0.9);
    const noteW = Math.min(70, halfW / 6);

    let fill: string;
    if (n.hit) fill = 'rgba(120, 255, 160, 0.95)';
    else if (n.missed) fill = 'rgba(255, 90, 120, 0.5)';
    else fill = opts.noteRestingColor(n.midi);

    // Modern note tile: bigger radius (8px vs 6), vertical highlight so
    // the tile reads as a glass pill instead of a flat block, and a
    // soft glow scaled to the player's expected response. Fonts switch
    // to a rounded family to match the kids-app feel.
    const tileX = x - noteW / 2;
    const tileY = y - noteH;
    const tileR = Math.min(10, noteH / 2);
    if (!detailed) {
      ctx.shadowBlur = 0;
      ctx.fillStyle = fill;
      roundRect(ctx, tileX, tileY, noteW, noteH, tileR);
      ctx.fill();
      if (!n.hit && !n.missed && noteH >= 10 && noteW >= 22) {
        const name = opts.midiToPitchName(n.midi);
        const px = Math.max(9, Math.min(13, Math.round(noteH * 0.7)));
        const sprite = getLabelSprite(name, px);
        if (sprite) {
          ctx.drawImage(
            sprite.img,
            x - sprite.w / 2,
            y - noteH / 2 - sprite.h / 2,
            sprite.w,
            sprite.h
          );
        } else {
          ctx.fillStyle = LABEL_COLOR;
          ctx.font = 'bold ' + px + 'px ' + LABEL_FONT_FAMILY;
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          ctx.fillText(name, x, y - noteH / 2);
          ctx.textBaseline = 'alphabetic';
        }
      }
      continue;
    }
    ctx.shadowBlur = useShadow ? (n.hit ? 22 : 10) : 0;
    ctx.shadowColor = fill;

    // Base fill.
    ctx.fillStyle = fill;
    roundRect(ctx, tileX, tileY, noteW, noteH, tileR);
    ctx.fill();

    // Glossy top highlight — only on un-hit / un-missed notes.
    // 正規化1本キャッシュ + translate/scale（モジュール冒頭コメント参照）。
    if (!n.hit && !n.missed && noteH > 14) {
      ctx.shadowBlur = 0;
      if (_glossGradCtx !== ctx || !_glossGradCached) {
        const g = ctx.createLinearGradient(0, 0, 0, 1);
        g.addColorStop(0, 'rgba(255, 255, 255, 0.35)');
        g.addColorStop(1, 'rgba(255, 255, 255, 0)');
        _glossGradCached = g;
        _glossGradCtx = ctx;
      }
      const glossH = noteH * 0.55;
      roundRect(ctx, tileX, tileY, noteW, glossH, tileR); // パスは変換前に記録
      ctx.save();
      ctx.translate(0, tileY);
      ctx.scale(1, glossH);
      ctx.fillStyle = _glossGradCached;
      ctx.fill();
      ctx.restore();
    }
    ctx.shadowBlur = 0;

    // Hand letter — small + faded, above the tile. Friendlier rounded font.
    ctx.fillStyle = n.hand === 'L' ? 'rgba(180, 220, 255, 0.95)' : 'rgba(255, 200, 220, 0.95)';
    ctx.font = 'bold 10px "Hiragino Maru Gothic ProN", "Quicksand", sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText(n.hand, x, y - noteH - 4);

    // Pitch label — kana name (ド/レ/ミ/...) inside the tile so the kid
    // knows what to play. Was hidden on noteH ≤ 18 px (short 16-note
    // passages like Liszt's La Campanella all hit the floor 14 px and
    // dropped pitch labels). Now: show it scaled down so even 14 px
    // tiles get a label, just smaller. Below ~10 px it's illegible
    // anyway so we still skip.
    if (!n.hit && !n.missed && noteH >= 10 && noteW >= 22) {
      const labelPx = Math.max(9, Math.min(13, Math.round(noteH * 0.7)));
      ctx.fillStyle = 'rgba(20, 10, 35, 0.92)';
      ctx.font = 'bold ' + labelPx + 'px "Hiragino Maru Gothic ProN", "Quicksand", sans-serif';
      ctx.textBaseline = 'middle';
      ctx.fillText(opts.midiToPitchName(n.midi), x, y - noteH / 2);
      ctx.textBaseline = 'alphabetic';
    }

    // Moment-of-hit bloom — a soft light-ring flourish so a correct note POPS
    // pleasantly instead of just turning green. Time-gated on hitFxMs so it
    // fires once per hit and decays; drawn last so it blooms over the tile.
    if (n.hit && n.hitFxMs != null) {
      const age = timing.nowMs - n.hitFxMs;
      if (age >= 0 && age < HIT_BLOOM_MS) {
        drawHitBloom(ctx, x, y - noteH / 2, Math.max(8, noteW * 0.55), age, useShadow);
      }
    }

    // Trill / tremolo collapse — data-layer clustering in
    // section-notes.ts already extended this tile's durMs to cover
    // the full burst, so the tile renders as a slightly longer note
    // and reads naturally as "hold/trill this key" without any
    // explicit ×N badge. Earlier iterations painted a yellow chip
    // + chevrons, but for a kids' app that's visual noise — the
    // longer tile speaks for itself, and the practice cursor only
    // requires one hit per cluster (forgiving for young learners).
  }

  // Current expected note ▼ indicator at the hit line
  const cur = notes[view.currentNoteIdx];
  if (cur && !cur.hit && !cur.missed) {
    const x = noteX(cur);
    ctx.fillStyle = 'rgba(255,255,255,0.95)';
    ctx.font = 'bold 28px sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText('▼', x, hitLineY - winPx - 4);
    ctx.font = 'bold 18px sans-serif';
    ctx.fillStyle = cur.hand === 'L' ? 'rgba(180,220,255,1)' : 'rgba(255,200,220,1)';
    ctx.fillText(cur.hand + ' · ' + opts.midiToPitchName(cur.midi), x, hitLineY + 32);
  }

  // Live combo — centred above the hit line, number over a small COMBO
  // caption. Centre is the genre-standard placement because that is where the
  // player's eyes already are; the previous small `×N` at the right edge was
  // outside the reading path and easy to miss entirely. Still gentle: it
  // appears from COMBO_SHOW_MIN and simply stops being drawn on a break (the
  // MISS verdict already says why — no shame copy, banned-list).
  const combo = opts.sectionCombo ?? 0;
  if (combo >= COMBO_SHOW_MIN) {
    // Grows a little with the streak, capped so a long run can't dominate
    // the lane. 30 px at 5, 40 px from 50.
    const comboPx = Math.min(40, 30 + Math.floor(combo / 10) * 2);
    ctx.save();
    ctx.textAlign = 'center';
    if (useShadow) {
      ctx.shadowColor = 'rgba(255, 220, 130, 0.7)';
      ctx.shadowBlur = 12;
    }
    ctx.fillStyle = 'rgba(255, 232, 160, 0.92)';
    ctx.font = 'bold ' + comboPx + 'px "Hiragino Maru Gothic ProN", "Quicksand", sans-serif';
    ctx.fillText(String(combo), midX, hitLineY - winPx - 46);
    ctx.shadowBlur = 0;
    ctx.font = 'bold 10px "Hiragino Maru Gothic ProN", "Quicksand", sans-serif';
    ctx.fillStyle = 'rgba(255, 226, 160, 0.7)';
    ctx.fillText('COMBO', midX, hitLineY - winPx - 32);
    ctx.restore();
  }

  // Live judgement panel — running accuracy + per-tier counts, top-right of
  // the lane. Drawn after the notes so it stays readable, before the count-in
  // overlay so the countdown wins the frame it owns.
  // NOTE on cost: this panel is ~11 fillText + 2 font parses per frame for a
  // value that changes ~10×/s, and the hit-error bar below is up to 32 fillRect
  // for a picture that is pixel-identical between presses. The right fix is an
  // offscreen bitmap invalidated by a tally version counter — NOT skipping the
  // draw while the tally is empty: the `--` opening state is deliberate (a run
  // must not open on a discouraging 0%), so it has to stay on screen.
  if (opts.judge) {
    // On a phone the top bar spans the screen and wraps to two rows, so it
    // covered this panel. There it drops below the bar, like the hand labels;
    // on a wider screen the bar is a centred pill and the panel sits beside it.
    const judgeTopY =
      W <= JUDGE_PANEL_NARROW_W && opts.handLabelMinY != null
        ? Math.max(laneTop + 34, opts.handLabelMinY + 4)
        : laneTop + 34;
    drawJudgePanel(ctx, opts.judge, W - padX - 10, judgeTopY, useShadow);
  }

  // Hit-error bar — the direction/consistency read-out, just below the hit
  // line where the eye already is after a press.
  if (opts.errorRing && opts.errorRing.len > 0) {
    drawErrorBar(ctx, opts.errorRing, opts.judgeProfile, midX, hitLineY + 52);
  }

  // Boss flair — pulsing pink overlay
  if (view.isBoss) {
    ctx.fillStyle = 'rgba(255, 100, 150, ' + (0.05 + 0.05 * Math.sin(timing.nowMs * 0.005)) + ')';
    ctx.fillRect(padX, laneTop, usableW, laneHeight);
  }

  // Count-in countdown — N → … → 1 → GO!, driven by realElapsedMs so the
  // animation completes regardless of the parked practice clock. realElapsedMs
  // is negative during the audio pre-roll (Tone's lookAhead + audioStartLead);
  // we want the count to appear in lockstep with the FIRST audible beep, so
  // skip drawing entirely while the kid hasn't heard anything yet.
  //
  // クリック列は「GO（ダウンビート）から逆向きに beats × clickMs」で
  // 配置される（audio-scheduler.scheduleCountInBeeps と同一アンカー）。
  // 弱起では GO が countInMs より後ろへずれ、最初のクリックまでの
  // 頭の無音区間（ピックアップ長ぶん）には数字を出さない — 数字は常に
  // 可聴クリックと同時に切り替わる。
  const goMs = opts.countInGoMs ?? opts.countInMs;
  const totalBeats = opts.countInBeats && opts.countInBeats > 0 ? opts.countInBeats : 4;
  const clickMs =
    opts.countInClickMs && opts.countInClickMs > 0
      ? opts.countInClickMs
      : opts.countInMs / totalBeats;
  const firstClickMs = goMs - totalBeats * clickMs;
  const ctElapsed = timing.realElapsedMs;
  if (ctElapsed >= Math.max(0, firstClickMs) && ctElapsed < goMs + 400) {
    const beatIdx = Math.min(
      totalBeats - 1,
      Math.max(0, Math.floor((ctElapsed - firstClickMs) / clickMs))
    );
    const remaining = totalBeats - beatIdx;
    const slotMs = ctElapsed - firstClickMs - beatIdx * clickMs;
    const slotProgress = 1 - Math.min(1, slotMs / clickMs);
    const isGo = ctElapsed >= goMs;
    const text = isGo ? opts.countInGoLabel : String(remaining);
    const pop = isGo
      ? Math.max(0, 1 + 0.4 * Math.sin(((ctElapsed - goMs) / 400) * Math.PI))
      : 0.7 + 0.6 * slotProgress;
    const alpha = isGo ? Math.max(0, 1 - (ctElapsed - goMs) / 400) : 0.95;

    ctx.save();
    ctx.translate(W / 2, hitLineY - 60);
    ctx.scale(pop, pop);
    ctx.textAlign = 'center';
    ctx.font = 'bold ' + (isGo ? '72' : '120') + 'px sans-serif';
    ctx.shadowBlur = useShadow ? 30 : 0;
    ctx.shadowColor = isGo ? 'rgba(255, 220, 130, .9)' : 'rgba(255, 180, 220, .9)';
    ctx.fillStyle = isGo
      ? 'rgba(255, 230, 130, ' + alpha + ')'
      : 'rgba(255, 230, 240, ' + alpha + ')';
    ctx.fillText(text, 0, 0);
    ctx.shadowBlur = 0;
    ctx.restore();
  }

  ctx.restore();
}

function roundRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number
): void {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

/**
 * Draw a small pill-shaped chip with text. Used for the L / R hand labels
 * at the top of each lane half — replaces the previous tiny grey label
 * that was nearly invisible.
 */
function drawChip(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  label: string,
  textColor: string,
  bgColor: string
): void {
  const padX = 10;
  const h = 20;
  const w = ctx.measureText(label).width + padX * 2;
  const x = cx - w / 2;
  const y = cy - h / 2;
  ctx.fillStyle = bgColor;
  roundRect(ctx, x, y, w, h, h / 2);
  ctx.fill();
  ctx.fillStyle = textColor;
  ctx.fillText(label, cx, cy);
}
