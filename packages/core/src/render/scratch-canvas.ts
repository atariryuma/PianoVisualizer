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
