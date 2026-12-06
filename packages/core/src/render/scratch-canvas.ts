// A canvas to draw into off screen, where the environment has one.
//
// @piano/core is DOM-free, so the canvas is looked up on `globalThis` at call
// time. Callers must handle `null` (unit tests under Node, a worker without
// OffscreenCanvas) by drawing directly instead.

export type ScratchCanvas = OffscreenCanvas | HTMLCanvasElement;
export type ScratchContext = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;

export interface Scratch {
  canvas: ScratchCanvas;
  ctx: ScratchContext;
}

export function createScratchCanvas(width: number, height: number): Scratch | null {
  try {
    const g = globalThis as {
      OffscreenCanvas?: new (w: number, h: number) => OffscreenCanvas;
      document?: { createElement(tag: 'canvas'): HTMLCanvasElement };
    };
    let canvas: ScratchCanvas;
    if (typeof g.OffscreenCanvas === 'function') {
      canvas = new g.OffscreenCanvas(width, height);
    } else if (g.document && typeof g.document.createElement === 'function') {
      canvas = g.document.createElement('canvas');
      canvas.width = width;
      canvas.height = height;
    } else {
      return null;
    }
    const ctx = canvas.getContext('2d') as ScratchContext | null;
    return ctx ? { canvas, ctx } : null;
  } catch {
    return null;
  }
}

/** Device pixels per unit of `ctx`'s current coordinate system (the play
 *  canvas draws in CSS px under `setTransform(dpr)`). 1 where the context
 *  cannot say (a test stub). */
export function deviceScaleOf(ctx: { getTransform?: () => { a: number } }): number {
  if (typeof ctx.getTransform !== 'function') return 1;
  const a = ctx.getTransform().a;
  return a > 0 && Number.isFinite(a) ? a : 1;
}

let _layerRepaintAt = NaN;

/**
 * Ask to repaint a cached layer on the frame stamped `timeMs`. Only the first
 * caller of a frame gets a yes: two layers that fall due together (the aurora
 * and the centre halo share a period) would otherwise put both repaints into
 * one frame, and that frame is the one that misses its deadline. The refused
 * layer stays due and repaints on the next frame.
 */
export function claimLayerRepaint(timeMs: number): boolean {
  if (timeMs === _layerRepaintAt) return false;
  _layerRepaintAt = timeMs;
  return true;
}
