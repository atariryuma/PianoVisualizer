// The big soft layers (aurora, centre halo) and the key beams on a machine with
// no GPU. Measured there on 2026-12-06, per full-screen layer and frame: a 1:1
// copy 0.8 ms, a gradient fill 4 to 5 ms, a small picture stretched with
// smoothing 6 ms. These tests pin the two rules that came out of it: a cached
// layer is repainted a few times a second (and only when it changed) and
// copied UNSCALED in between, and
// a gradient is never built per held key per frame.

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { makeCanvasStub, type CanvasStub } from './_fixtures/canvas-stub';

interface FakeCanvas {
  width: number;
  height: number;
  stub: CanvasStub;
  getContext(): CanvasRenderingContext2D;
}

let made: FakeCanvas[] = [];

beforeEach(() => {
  made = [];
  vi.resetModules();
  class FakeOffscreenCanvas implements FakeCanvas {
    stub = makeCanvasStub();
    constructor(
      public width: number,
      public height: number
    ) {
      made.push(this);
    }
    getContext() {
      return this.stub.ctx;
    }
  }
  vi.stubGlobal('OffscreenCanvas', FakeOffscreenCanvas);
});

afterEach(() => {
  vi.unstubAllGlobals();
});

const COLORS = ['#f0f', '#0ff', '#ff0'];

function glowOpts(timeMs: number) {
  return {
    screenW: 800,
    screenH: 600,
    smoothEnergy: 0.5,
    flow: 90,
    glowExtra: 0,
    glowPrefix: 'rgba(139,92,246,',
    cached: true,
    timeMs,
  };
}

function auroraOpts(timeMs: number) {
  return {
    screenW: 800,
    screenH: 600,
    flow: 90,
    themeColors: COLORS,
    timeMs,
    cached: true,
  };
}

describe('claimLayerRepaint', () => {
  it('lets one layer repaint per frame', async () => {
    const { claimLayerRepaint } = await import('../src/render/scratch-canvas');
    expect(claimLayerRepaint(1000)).toBe(true);
    expect(claimLayerRepaint(1000)).toBe(false);
    expect(claimLayerRepaint(1016)).toBe(true);
  });
});

describe('drawCenterGlow, cached', () => {
  it('paints the gradient off screen and copies it, without a gradient on the play canvas', async () => {
    const { drawCenterGlow } = await import('../src/render/center-glow');
    const main = makeCanvasStub();
    drawCenterGlow(main.ctx, glowOpts(1000));
    expect(made).toHaveLength(1);
    expect(made[0].stub.countCalls('createRadialGradient')).toBe(1);
    expect(main.countCalls('createRadialGradient')).toBe(0);
    expect(main.countCalls('fillRect')).toBe(0);
    expect(main.countCalls('drawImage')).toBe(1);
  });

  it('copies 1:1: the source box and the destination box are the same size', async () => {
    const { drawCenterGlow } = await import('../src/render/center-glow');
    const main = makeCanvasStub();
    drawCenterGlow(main.ctx, glowOpts(1000));
    const a = main.calls.find((c) => c.method === 'drawImage')!.args as number[];
    // (image, sx, sy, sw, sh, dx, dy, dw, dh)
    expect(a).toHaveLength(9);
    expect(a[7]).toBe(a[3]);
    expect(a[8]).toBe(a[4]);
  });

  it('does not repaint while the halo keeps its size: strength is applied by the copy', async () => {
    const { drawCenterGlow } = await import('../src/render/center-glow');
    const main = makeCanvasStub();
    drawCenterGlow(main.ctx, glowOpts(1000));
    // One second of frames at the same radius: one paint, 63 copies.
    for (let t = 1016; t < 2000; t += 16) drawCenterGlow(main.ctx, glowOpts(t));
    expect(made[0].stub.countCalls('createRadialGradient')).toBe(1);
    expect(main.countCalls('drawImage')).toBe(63);
  });

  it('repaints when the size has moved, at most 20 times a second', async () => {
    const { drawCenterGlow } = await import('../src/render/center-glow');
    const main = makeCanvasStub();
    const grown = (t: number) => ({ ...glowOpts(t), smoothEnergy: 0.8 });
    drawCenterGlow(main.ctx, glowOpts(1000));
    drawCenterGlow(main.ctx, grown(1016));
    drawCenterGlow(main.ctx, grown(1033));
    expect(made[0].stub.countCalls('createRadialGradient')).toBe(1);
    drawCenterGlow(main.ctx, grown(1050));
    expect(made[0].stub.countCalls('createRadialGradient')).toBe(2);
    expect(made).toHaveLength(1);
  });

  it('ignores a change of size too small to see', async () => {
    const { drawCenterGlow } = await import('../src/render/center-glow');
    const main = makeCanvasStub();
    drawCenterGlow(main.ctx, glowOpts(1000));
    drawCenterGlow(main.ctx, { ...glowOpts(1100), smoothEnergy: 0.51 });
    expect(made[0].stub.countCalls('createRadialGradient')).toBe(1);
  });

  it('repaints at once when the theme changes', async () => {
    const { drawCenterGlow } = await import('../src/render/center-glow');
    const main = makeCanvasStub();
    drawCenterGlow(main.ctx, glowOpts(1000));
    drawCenterGlow(main.ctx, { ...glowOpts(1016), glowPrefix: 'rgba(0,200,255,' });
    expect(made[0].stub.countCalls('createRadialGradient')).toBe(2);
  });

  it('draws the gradient directly where no off-screen canvas exists', async () => {
    vi.unstubAllGlobals();
    const { drawCenterGlow } = await import('../src/render/center-glow');
    const main = makeCanvasStub();
    drawCenterGlow(main.ctx, glowOpts(1000));
    expect(main.countCalls('createRadialGradient')).toBe(1);
    expect(main.countCalls('fillRect')).toBe(1);
    expect(main.countCalls('drawImage')).toBe(0);
  });
});

describe('drawAurora, cached', () => {
  it('paints the bands off screen and copies them unscaled', async () => {
    const { drawAurora } = await import('../src/render/background');
    const main = makeCanvasStub();
    drawAurora(main.ctx, auroraOpts(1000));
    expect(made).toHaveLength(1);
    expect(made[0].stub.countCalls('fill')).toBe(3);
    expect(main.countCalls('fill')).toBe(0);
    const a = main.calls.find((c) => c.method === 'drawImage')!.args as number[];
    // (image, dx, dy, dw, dh): the destination is the picture's own size.
    expect(a[3]).toBe(made[0].width);
    expect(a[4]).toBe(made[0].height);
    expect(made[0].width).toBe(800);
  });

  it('repaints 15 times a second, not on every frame', async () => {
    const { drawAurora } = await import('../src/render/background');
    const main = makeCanvasStub();
    drawAurora(main.ctx, auroraOpts(1000));
    drawAurora(main.ctx, auroraOpts(1016));
    drawAurora(main.ctx, auroraOpts(1033));
    drawAurora(main.ctx, auroraOpts(1050));
    expect(made[0].stub.countCalls('fill')).toBe(3);
    expect(main.countCalls('drawImage')).toBe(4);
    drawAurora(main.ctx, auroraOpts(1066));
    expect(made[0].stub.countCalls('fill')).toBe(6);
  });

  it('paints the same bands directly when not cached', async () => {
    const { drawAurora } = await import('../src/render/background');
    const main = makeCanvasStub();
    drawAurora(main.ctx, { ...auroraOpts(1000), cached: false });
    expect(made).toHaveLength(0);
    expect(main.countCalls('fill')).toBe(3);
    expect(main.countCalls('drawImage')).toBe(0);
  });
});

describe('aurora and halo together', () => {
  it('never repaint on the same frame once both are running', async () => {
    const { drawAurora } = await import('../src/render/background');
    const { drawCenterGlow } = await import('../src/render/center-glow');
    const main = makeCanvasStub();
    const grown = (t: number) => ({ ...glowOpts(t), smoothEnergy: 0.8 });
    // Frame 1 creates both pictures (a new picture is always painted).
    drawAurora(main.ctx, auroraOpts(1000));
    drawCenterGlow(main.ctx, glowOpts(1000));
    const [aurora, glow] = made;
    // Later both are due: the aurora goes first, the halo waits a frame.
    drawAurora(main.ctx, auroraOpts(1070));
    drawCenterGlow(main.ctx, grown(1070));
    expect(aurora.stub.countCalls('fill')).toBe(6);
    expect(glow.stub.countCalls('createRadialGradient')).toBe(1);
    drawAurora(main.ctx, auroraOpts(1086));
    drawCenterGlow(main.ctx, grown(1086));
    expect(aurora.stub.countCalls('fill')).toBe(6);
    expect(glow.stub.countCalls('createRadialGradient')).toBe(2);
  });
});

describe('drawMidiBeams', () => {
  it('builds one gradient per colour, not one per held key per frame', async () => {
    const { drawMidiBeams } = await import('../src/render/midi-beams');
    const main = makeCanvasStub();
    const view = {
      activeNotes: new Map([
        [60, { velocity: 100, onTimeMs: 0 }],
        [64, { velocity: 100, onTimeMs: 0 }],
      ]),
      sustainedNotes: new Set<number>(),
    };
    const opts = {
      kbTop: 500,
      timeMs: 1000,
      midiToScreenX: (m: number) => m * 10,
      noteThemeColor: () => '#f0f',
    };
    for (let frame = 0; frame < 5; frame++) drawMidiBeams(main.ctx, view, opts);
    expect(main.countCalls('createLinearGradient')).toBe(0);
    expect(main.countCalls('drawImage')).toBe(10);
    // Both keys share a colour, so one picture serves all ten beams.
    expect(made).toHaveLength(1);
    expect(made[0].stub.countCalls('createLinearGradient')).toBe(1);
  });
});
