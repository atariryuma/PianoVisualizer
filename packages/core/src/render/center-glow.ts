// Center radial-gradient glow — the soft halo that swells in the middle of
// the canvas with audio energy + flow + the encouragement glow-pulse boost.
//
// Pure: no globals, no THEMES dep. The caller passes `theme.glow` (the rgba
// prefix string) so the module stays decoupled from the theme tables.

import {
  claimLayerRepaint,
  createScratchCanvas,
  deviceScaleOf,
  type Scratch,
  type ScratchContext,
} from './scratch-canvas';

export interface CenterGlowOptions {
  screenW: number;
  screenH: number;
  /** Smoothed audio energy (0..~1). Drives the base radius. */
  smoothEnergy: number;
  /** Current flow (0..100). Adds linear-radius growth + alpha boost. */
  flow: number;
  /** Encouragement glow-pulse intensity (0..~1.5). Adds extra radius + alpha. */
  glowExtra: number;
  /** Theme glow prefix, e.g. `'rgba(139,92,246,'` (caller appends alpha + ')'). */
  glowPrefix: string;
  /** Keep a picture of the halo, repaint it only when its size has moved (at
   *  most 20 times a second) and copy it in between (the reduced quality
   *  levels). Needs `timeMs`. */
  cached?: boolean;
  /** Wall-clock ms, for `cached`. */
  timeMs?: number;
}

/** `cached` repaints the halo no more often than this (20 times a second). */
const GLOW_REPAINT_MS = 48;
let _glowScratch: Scratch | null = null;
let _glowW = 0;
let _glowH = 0;
let _glowPaintedAt = 0;
let _glowPaintedPrefix = '';
let _glowPaintedSize = 0;
/** `cached` leaves the picture alone while the halo's radius is within this
 *  share of the painted one. */
const GLOW_SIZE_TOLERANCE = 0.04;
/** The device-pixel box the last repaint covered. */
let _glowBoxX = 0;
let _glowBoxY = 0;
let _glowBoxW = 0;
let _glowBoxH = 0;

function paintGlow(
  c: ScratchContext,
  W: number,
  H: number,
  glowSize: number,
  glowAlpha: number,
  glowPrefix: string
): void {
  const grad = c.createRadialGradient(W / 2, H / 2, 0, W / 2, H / 2, glowSize);
  grad.addColorStop(0, glowPrefix + glowAlpha + ')');
  grad.addColorStop(1, 'transparent');
  c.fillStyle = grad;
  // Fill only the square the halo can reach. Beyond the outer radius the
  // gradient is fully transparent, so the picture is identical — but a
  // full-canvas fill made a software rasterizer (an old PC with no usable GPU)
  // evaluate the gradient for every pixel of the screen on every frame. That
  // one call was 80 % of the free-play frame at 1920×1080 without a GPU.
  const x0 = Math.max(0, W / 2 - glowSize);
  const y0 = Math.max(0, H / 2 - glowSize);
  const x1 = Math.min(W, W / 2 + glowSize);
  const y1 = Math.min(H, H / 2 + glowSize);
  c.fillRect(x0, y0, x1 - x0, y1 - y0);
}

/**
 * Draw the center radial-gradient halo. No-op when both `smoothEnergy` and
 * `glowExtra` are below the visibility floor (matches legacy gate
 * `smoothEnergy > 0.04 || glowExtra > 0.02`).
 *
 * Math, faithful to legacy:
 *   baseGlow  = W × 0.3 × smoothEnergy + 100 + flow × 3
 *   glowSize  = baseGlow + glowExtra × W × 0.2
 *   glowAlpha = min(0.4, 0.08 + flow × 0.002 + glowExtra × 0.15)
 */
export function drawCenterGlow(ctx: CanvasRenderingContext2D, opts: CenterGlowOptions): void {
  if (opts.smoothEnergy <= 0.04 && opts.glowExtra <= 0.02) return;

  const W = opts.screenW;
  const H = opts.screenH;
  const baseGlow = W * 0.3 * opts.smoothEnergy + 100 + opts.flow * 3;
  const glowSize = baseGlow + opts.glowExtra * W * 0.2;
  const glowAlpha = Math.min(0.4, 0.08 + opts.flow * 0.002 + opts.glowExtra * 0.15);
  // At the top stage the halo covers most of the screen, and a radial
  // gradient is evaluated per pixel: a fifth of the frame with no GPU. With
  // `cached` it is painted off screen at the same pixel density at most 20
  // times a second and copied 1:1 in between (see `drawAurora` for the
  // numbers, and for why the copy is never a stretched small picture).
  if (opts.cached && opts.timeMs !== undefined) {
    const s = deviceScaleOf(ctx);
    const sw = Math.ceil(W * s);
    const sh = Math.ceil(H * s);
    const fresh = !_glowScratch || _glowW !== sw || _glowH !== sh;
    if (fresh && sw > 0 && sh > 0) {
      _glowScratch = createScratchCanvas(sw, sh);
      _glowW = sw;
      _glowH = sh;
    }
    const scratch = _glowScratch;
    if (scratch) {
      const t = opts.timeMs;
      // The picture holds the halo at full strength; its strength is applied
      // by the copy, every frame, for free. So a repaint is needed only when
      // the SIZE has moved, and a soft halo hides a few percent of that.
      const moved = Math.abs(glowSize - _glowPaintedSize) > _glowPaintedSize * GLOW_SIZE_TOLERANCE;
      const due =
        opts.glowPrefix !== _glowPaintedPrefix ||
        (moved && (t - _glowPaintedAt >= GLOW_REPAINT_MS || t < _glowPaintedAt));
      if (fresh || (due && claimLayerRepaint(t))) {
        const c = scratch.ctx;
        c.setTransform(1, 0, 0, 1, 0, 0);
        c.clearRect(_glowBoxX, _glowBoxY, _glowBoxW, _glowBoxH);
        c.setTransform(s, 0, 0, s, 0, 0);
        paintGlow(c, W, H, glowSize, 1, opts.glowPrefix);
        _glowBoxX = Math.max(0, Math.floor((W / 2 - glowSize) * s));
        _glowBoxY = Math.max(0, Math.floor((H / 2 - glowSize) * s));
        _glowBoxW = Math.min(sw, Math.ceil((W / 2 + glowSize) * s)) - _glowBoxX;
        _glowBoxH = Math.min(sh, Math.ceil((H / 2 + glowSize) * s)) - _glowBoxY;
        _glowPaintedAt = t;
        _glowPaintedPrefix = opts.glowPrefix;
        _glowPaintedSize = glowSize;
      }
      if (_glowBoxW > 0 && _glowBoxH > 0) {
        const prev = ctx.globalAlpha;
        ctx.globalAlpha = prev * glowAlpha;
        ctx.drawImage(
          scratch.canvas,
          _glowBoxX,
          _glowBoxY,
          _glowBoxW,
          _glowBoxH,
          _glowBoxX / s,
          _glowBoxY / s,
          _glowBoxW / s,
          _glowBoxH / s
        );
        ctx.globalAlpha = prev;
      }
      return;
    }
  }
  paintGlow(ctx, W, H, glowSize, glowAlpha, opts.glowPrefix);
}
