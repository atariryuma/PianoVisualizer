// @vitest-environment happy-dom
//
// Adaptive render quality: what a level means, and that the boot path stays
// free of the heavy vendor chunks.

import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  QUALITY_LEVELS,
  QUALITY_STORAGE_KEY,
  getQualityLevel,
  getQualitySpec,
  onQualityChange,
  recordFrame,
  resetRenderQualityForTests,
} from '../src/render-quality';
import { createCanvasResize } from '../src/viewport-layout';

const SRC = resolve(dirname(fileURLToPath(import.meta.url)), '../src');
const read = (name: string): string => readFileSync(resolve(SRC, name), 'utf8');

function feed(seconds: number, dtAt: (i: number) => number): void {
  let t = 0;
  let i = 0;
  while (t < seconds * 1000) {
    const dt = dtAt(i++);
    recordFrame(dt);
    t += dt;
  }
}
const jittery = (i: number): number => 24 + ((i * 7) % 5) * 6;

beforeEach(() => {
  localStorage.removeItem(QUALITY_STORAGE_KEY);
  resetRenderQualityForTests();
});

describe('render quality levels', () => {
  it('level 0 changes nothing: uncapped resolution, full particles, glow allowed', () => {
    expect(QUALITY_LEVELS[0]).toEqual({ dprCap: Infinity, particleScale: 1, shadowBlur: true });
    expect(getQualityLevel()).toBe(0);
  });

  it('each level is no more expensive than the one before', () => {
    for (let i = 1; i < QUALITY_LEVELS.length; i++) {
      expect(QUALITY_LEVELS[i].dprCap).toBeLessThanOrEqual(QUALITY_LEVELS[i - 1].dprCap);
      expect(QUALITY_LEVELS[i].particleScale).toBeLessThanOrEqual(
        QUALITY_LEVELS[i - 1].particleScale
      );
    }
    // Never below 1 device pixel per CSS pixel: that would blur text for nothing.
    expect(QUALITY_LEVELS[QUALITY_LEVELS.length - 1].dprCap).toBeGreaterThanOrEqual(1);
  });

  it('stays at level 0 and stores nothing while frames are on time', () => {
    const seen = vi.fn();
    onQualityChange(seen);
    feed(120, () => 16.7);
    expect(getQualityLevel()).toBe(0);
    expect(seen).not.toHaveBeenCalled();
    expect(localStorage.getItem(QUALITY_STORAGE_KEY)).toBeNull();
  });

  it('notifies listeners and remembers the level a slow device settles at', () => {
    const seen = vi.fn();
    onQualityChange(seen);
    feed(5, jittery);
    expect(getQualityLevel()).toBe(1);
    expect(seen).toHaveBeenCalledWith(QUALITY_LEVELS[1], 1);
    expect(localStorage.getItem(QUALITY_STORAGE_KEY)).toBe('1');

    // Next launch starts there instead of re-learning it through stutter.
    resetRenderQualityForTests();
    expect(getQualitySpec()).toBe(QUALITY_LEVELS[1]);
  });

  it('ignores a stored level that is not one of ours', () => {
    localStorage.setItem(QUALITY_STORAGE_KEY, '99');
    resetRenderQualityForTests();
    expect(getQualityLevel()).toBe(0);
  });

  it('forgets the stored level when the slowness turns out to be a 30 fps cap', () => {
    feed(60, () => 33.3);
    expect(getQualityLevel()).toBe(0);
    expect(localStorage.getItem(QUALITY_STORAGE_KEY)).toBeNull();
  });
});

describe('canvas backing store follows the quality cap', () => {
  function fixture(cap: () => number) {
    const canvas = document.createElement('canvas');
    const ctx = { setTransform: vi.fn() };
    const cr = createCanvasResize({
      canvas,
      ctx: ctx as unknown as CanvasRenderingContext2D,
      isRunning: () => false,
      getStarCount: () => 10,
      initBackground: () => ({ stars: [] }) as never,
      win: { innerWidth: 1000, innerHeight: 600, devicePixelRatio: 2 },
      getComputedStyle: () => ({ getPropertyValue: () => '0' }) as unknown as CSSStyleDeclaration,
      getDprCap: cap,
    });
    return { canvas, ctx, cr };
  }

  it('uses the full devicePixelRatio when uncapped', () => {
    const { canvas, cr } = fixture(() => Infinity);
    cr.resize();
    expect([canvas.width, canvas.height]).toEqual([2000, 1200]);
  });

  it('reallocates at the capped scale when the cap changes, keeping CSS-pixel drawing', () => {
    let cap = Infinity;
    const { canvas, ctx, cr } = fixture(() => cap);
    cr.resize();
    cap = 1.5;
    const dim = cr.resize();
    expect([canvas.width, canvas.height]).toEqual([1500, 900]);
    expect(ctx.setTransform).toHaveBeenLastCalledWith(1.5, 0, 0, 1.5, 0, 0);
    // Logical size is untouched: nothing else has to know about the cap.
    expect([dim.W, dim.H]).toEqual([1000, 600]);
  });

  it('never upscales past the real devicePixelRatio', () => {
    const { canvas, cr } = fixture(() => 3);
    cr.resize();
    expect(canvas.width).toBe(2000);
  });
});

describe('boot path stays free of the heavy vendor chunks', () => {
  // A static import anywhere on the boot graph pulls the whole chunk back in
  // front of first paint, and nothing else would notice: the app still works.
  const STATIC_IMPORT = /^import\s+(?!type\b)[^;]*from\s+'(opensheetmusicdisplay|jszip)'/m;

  it.each(['main.ts', 'shell-bootstrap.ts', 'shell-osmd.ts', 'shell-user-library.ts'])(
    '%s does not statically import OSMD or JSZip',
    (file) => {
      expect(read(file)).not.toMatch(STATIC_IMPORT);
    }
  );

  it('vendor-lazy is the one place that loads them, dynamically', () => {
    const src = read('vendor-lazy.ts');
    expect(src).toMatch(/import\('opensheetmusicdisplay'\)/);
    expect(src).toMatch(/import\('jszip'\)/);
    expect(src).not.toMatch(STATIC_IMPORT);
  });
});
