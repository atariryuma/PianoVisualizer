// Background composites — twinkling star field, aurora bands, ground flowers.
//
// Pure: each draw fn takes ctx + opts (no globals, no CONFIG/THEMES). Star
// state is owned by the caller via initBackground(opts) → BgState; subsequent
// drawBgStars calls mutate the twinkle phase on the same state object.
//
// Layering (back-to-front): stars → aurora → flowers. Caller orchestrates.

import { drawFlower, drawShapeSprite } from './particles';
import {
  claimLayerRepaint,
  createScratchCanvas,
  deviceScaleOf,
  type Scratch,
  type ScratchContext,
} from './scratch-canvas';

export interface BgStar {
  x: number;
  y: number;
  size: number;
  /** Phase accumulator — mutated each frame by drawBgStars. */
  twinkle: number;
  /** Per-star phase increment per frame. */
  speed: number;
}

export interface BgState {
  stars: BgStar[];
}

export interface InitBackgroundOptions {
  screenW: number;
  screenH: number;
  /** Star field density (e.g. PERF_PROFILES tier value). */
  starCount: number;
  /** Optional injectable RNG (defaults to Math.random) — useful for tests. */
  rng?: () => number;
}

/**
 * Build the star field once. Re-call when the canvas resizes or the perf
 * tier changes — the legacy app rebuilt on every devicePixelRatio shift.
 */
export function initBackground(opts: InitBackgroundOptions): BgState {
  const rng = opts.rng ?? Math.random;
  const stars: BgStar[] = [];
  for (let i = 0; i < opts.starCount; i++) {
    stars.push({
      x: rng() * opts.screenW,
      y: rng() * opts.screenH,
      size: rng() * 2 + 0.5,
      twinkle: rng() * Math.PI * 2,
      speed: 0.01 + rng() * 0.02,
    });
  }
  return { stars };
}

export interface DrawBgStarsOptions {
  /** Current flow value (0..100). Drives both visibility and star size pulse. */
  flow: number;
  /** Theme color palette — stars cycle through these tints over time. */
  themeColors: readonly string[];
  /** フレーム時間の正規化係数（16.67ms = 60fps の1フレームを 1 とする）。
   *  twinkle 位相の前進をリフレッシュレート非依存にする。省略時 1
   *  （= 従来の per-frame 前進と同値）。 */
  dtNorm?: number;
  /** Share of the star field to draw, 0..1 (the first stars — a stable
   *  subset). A device that has stepped quality down passes less than 1: each
   *  star is an anti-aliased path fill, 120 of them a frame. Omitted = all. */
  starScale?: number;
}

/**
 * Paint the twinkling star field. No-op when flow visibility is below ~1%.
 * Mutates `bg.stars[i].twinkle` forward by `speed * dtNorm` each frame.
 */
export function drawBgStars(
  ctx: CanvasRenderingContext2D,
  bg: BgState,
  opts: DrawBgStarsOptions
): void {
  const visibility = Math.min(1, opts.flow / 30);
  if (visibility < 0.01) return;
  const cols = opts.themeColors;
  const dtNorm = opts.dtNorm ?? 1;
  const count = Math.min(bg.stars.length, Math.round(bg.stars.length * (opts.starScale ?? 1)));
  ctx.save();
  for (let i = 0; i < count; i++) {
    const s = bg.stars[i];
    s.twinkle += s.speed * dtNorm;
    const a = visibility * (0.3 + 0.7 * (Math.sin(s.twinkle) * 0.5 + 0.5));
    ctx.globalAlpha = a;
    ctx.beginPath();
    ctx.arc(s.x, s.y, s.size * (1 + opts.flow * 0.01), 0, Math.PI * 2);
    ctx.fillStyle = cols[Math.floor(s.twinkle) % cols.length] || '#fff';
    ctx.fill();
  }
  ctx.restore();
}

export interface DrawAuroraOptions {
  screenW: number;
  screenH: number;
  /** Current flow. Aurora appears once flow > 40 (intensity = (flow-40)/60). */
  flow: number;
  themeColors: readonly string[];
  /** Wall-clock time in ms — drives the band sway. */
  timeMs: number;
  /** Repaint the bands 15 times a second and copy the picture in between
   *  (the reduced quality levels). */
  cached?: boolean;
}

/** Where the aurora gradient reaches full transparency, as a share of H. */
const AURORA_FADE_END = 0.7;
/** How far above its resting line a band can swing, in CSS px (50 + 25). */
const AURORA_SWING = 80;
// オーロラ用グラデーションキャッシュ — lane.ts の寸法タプルキー方式と同型。
// 3本のバンドが毎フレーム createLinearGradient していた（3個/フレーム × 60fps）
// のを、(ctx, H) が同じ間は色文字列キーで再利用する。ctx / H が変わったら
// （リサイズ・コンテキスト再生成）全キャッシュを破棄。テーマ切替は色キーの
// 変化で自然に別エントリになる。
interface AuroraGradCache {
  ctx: unknown;
  H: number;
  byColor: Map<string, CanvasGradient>;
}
const _auroraGradDirect: AuroraGradCache = { ctx: null, H: -1, byColor: new Map() };
const _auroraGradScratch: AuroraGradCache = { ctx: null, H: -1, byColor: new Map() };

let _auroraScratch: Scratch | null = null;
let _auroraScratchW = 0;
let _auroraScratchH = 0;
let _auroraPaintedAt = 0;
let _auroraPaintedCols: readonly string[] | null = null;
/** `cached` repaints the bands this often (15 times a second). At the top
 *  stage a band's edge moves about 4 px in that time, at 15 % opacity. */
const AURORA_REPAINT_MS = 64;

/** The three bands, in screen coordinates, with whatever alpha `c` carries. */
function paintAuroraBands(
  c: ScratchContext,
  cache: AuroraGradCache,
  W: number,
  H: number,
  intensity: number,
  timeMs: number,
  cols: readonly string[]
): void {
  if (cache.ctx !== c || cache.H !== H) {
    cache.byColor.clear();
    cache.ctx = c;
    cache.H = H;
  }
  for (let band = 0; band < 3; band++) {
    c.beginPath();
    c.moveTo(0, H * 0.3 + band * 40);
    for (let x = 0; x <= W; x += 20) {
      const y =
        H * 0.3 +
        band * 40 +
        Math.sin(x * 0.005 + timeMs * 0.0008 + band) * 50 * intensity +
        Math.sin(x * 0.01 + timeMs * 0.001) * 25 * intensity;
      c.lineTo(x, y);
    }
    // Close the band where the gradient ends, not at the bottom of the screen.
    // Below H * 0.7 the gradient is fully transparent, so the picture is the
    // same, but a software rasterizer no longer evaluates it for the lower
    // 30 % of the screen three times a frame.
    c.lineTo(W, H * AURORA_FADE_END);
    c.lineTo(0, H * AURORA_FADE_END);
    c.closePath();
    const color = cols[band % cols.length] ?? '#fff';
    let grad = cache.byColor.get(color);
    if (!grad) {
      grad = c.createLinearGradient(0, H * 0.2, 0, H * AURORA_FADE_END);
      grad.addColorStop(0, color);
      grad.addColorStop(1, 'transparent');
      cache.byColor.set(color, grad);
    }
    c.fillStyle = grad;
    c.fill();
  }
}

/**
 * Sinusoidal aurora bands across the upper-middle of the canvas. No-op until
 * flow passes 40.
 *
 * With `cached` the bands are painted into an off-screen canvas of the SAME
 * pixel density at most 15 times a second, and that picture is copied to the
 * screen on every frame. Three gradient fills across the whole width were a
 * quarter of the frame at the top stage on a machine with no GPU, at every
 * quality level. Measured there (2026-12-06), per full-screen layer: a 1:1
 * copy 0.8 ms, a gradient fill 4 to 5 ms, a small picture stretched with
 * smoothing 6 ms. So the copy must not be scaled: a quarter-size picture
 * stretched to fit cost more than the gradients it replaced.
 */
export function drawAurora(ctx: CanvasRenderingContext2D, opts: DrawAuroraOptions): void {
  const intensity = Math.max(0, (opts.flow - 40) / 60);
  if (intensity < 0.01) return;
  const W = opts.screenW;
  const H = opts.screenH;
  const cols = opts.themeColors;
  const alpha = intensity * 0.15;

  if (opts.cached) {
    const s = deviceScaleOf(ctx);
    // Whole device pixels, so the copy lands 1:1.
    const topPx = Math.max(0, Math.floor((H * 0.3 - AURORA_SWING) * s));
    const sw = Math.ceil(W * s);
    const sh = Math.ceil(H * AURORA_FADE_END * s) - topPx;
    if (sw > 0 && sh > 0) {
      const fresh = !_auroraScratch || _auroraScratchW !== sw || _auroraScratchH !== sh;
      if (fresh) {
        _auroraScratch = createScratchCanvas(sw, sh);
        _auroraScratchW = sw;
        _auroraScratchH = sh;
      }
      const scratch = _auroraScratch;
      if (scratch) {
        const due =
          opts.timeMs - _auroraPaintedAt >= AURORA_REPAINT_MS ||
          opts.timeMs < _auroraPaintedAt ||
          cols !== _auroraPaintedCols;
        if (fresh || (due && claimLayerRepaint(opts.timeMs))) {
          const c = scratch.ctx;
          c.setTransform(1, 0, 0, 1, 0, 0);
          c.clearRect(0, 0, sw, sh);
          c.setTransform(s, 0, 0, s, 0, -topPx);
          c.globalAlpha = alpha;
          paintAuroraBands(c, _auroraGradScratch, W, H, intensity, opts.timeMs, cols);
          _auroraPaintedAt = opts.timeMs;
          _auroraPaintedCols = cols;
        }
        ctx.drawImage(scratch.canvas, 0, topPx / s, sw / s, sh / s);
        return;
      }
    }
  }

  ctx.save();
  ctx.globalAlpha = alpha;
  paintAuroraBands(ctx, _auroraGradDirect, W, H, intensity, opts.timeMs, cols);
  ctx.restore();
}

export interface DrawGroundFlowersOptions {
  screenW: number;
  screenH: number;
  /** Current flow. Flowers appear above flow 55 (intensity = (flow-55)/45). */
  flow: number;
  themeColors: readonly string[];
  /** Wall-clock time in ms — drives stem sway. */
  timeMs: number;
}

/**
 * Row of ground flowers along the bottom. Count and stem height scale with
 * flow intensity (above 55). Uses drawFlower from render/particles for the
 * petal geometry.
 */
export function drawGroundFlowers(
  ctx: CanvasRenderingContext2D,
  opts: DrawGroundFlowersOptions
): void {
  const intensity = Math.max(0, (opts.flow - 55) / 45);
  if (intensity < 0.01) return;
  const W = opts.screenW;
  const H = opts.screenH;
  const cols = opts.themeColors;
  ctx.save();
  ctx.globalAlpha = intensity * 0.5;
  const count = Math.floor(intensity * 12);
  for (let i = 0; i < count; i++) {
    const x = (i / (count - 1 || 1)) * W;
    const baseY = H - 20;
    const sway = Math.sin(opts.timeMs * 0.001 + i * 0.7) * 5;
    const s = 4 + intensity * 6;
    ctx.strokeStyle = 'rgba(100,180,100,' + intensity * 0.4 + ')';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(x, baseY);
    ctx.lineTo(x + sway, baseY - 20 - s * 2);
    ctx.stroke();
    const color = cols[i % cols.length] ?? '#fff';
    // Stamped from the cached sprite (see particles.ts); the path only where
    // no sprite can be made.
    if (!drawShapeSprite(ctx, 'flower', color, s, x + sway, baseY - 20 - s * 2)) {
      drawFlower(ctx, x + sway, baseY - 20 - s * 2, s, color, intensity, false);
    }
  }
  ctx.restore();
}
