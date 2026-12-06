// What each adaptive quality level costs, and the one place that state lives.
//
// The governor (quality-governor.ts) decides WHEN to step; this module says
// WHAT a step means and lets the three consumers read it: the canvas resize
// (backing-store resolution), the particle system (pool size, glow) and the
// render loop (which feeds the frame times in).
//
// Order of the levels = order of least visible loss first:
//   0  everything the perf tier allows                       (the only level a
//      device that holds its frame rate ever sees)
//   1  no shadowBlur glow, smaller particle pool, large gradient fills painted
//      as solid bands                                        (glow and per-pixel
//      gradient shading are the two most expensive canvas-2D operations; text
//      and tiles are untouched)
//   2  backing store capped at 1.5× CSS pixels               (fill-rate: a 2×
//      canvas is 1.8× the pixels of a 1.5× one)
//   3  backing store at 1× CSS pixels, particle pool halved again
//   4  backing store at 0.75× CSS pixels, upscaled by the browser
//   5  backing store at 0.5× CSS pixels, a smaller particle pool still
//
// The ripple cap falls with the levels too (see `rippleCap`).
//
// 4 and 5 exist for a PC with no usable GPU (a ten-year-old machine, or a
// Linux box whose driver the browser blocklists). There the canvas is
// rasterized on the CPU and the cost is the pixel count, nothing else — and
// such a machine is already at 1×, so levels 2 and 3 change nothing for it.
// Rendering below native resolution and letting the compositor upscale is what
// games do in that situation ("render scale"). Measured without a GPU at
// 1920×1080, 6× CPU throttle: 0.5× takes practice from 11 to 41 fps.
//
// A module-level singleton on purpose: there is exactly one play canvas, and
// threading this through shell-bootstrap would add three more deps bags to the
// composition root for a value with one owner.

import { createQualityGovernor, type QualityGovernor } from './quality-governor';

export interface QualityLevelSpec {
  /** Upper bound on canvas backing-store scale (device pixels per CSS pixel).
   *  Below 1 the canvas is drawn smaller than it is shown and upscaled. */
  dprCap: number;
  /** Multiplier on the perf tier's particle caps and ambient spawn rate. */
  particleScale: number;
  /** False forces shadowBlur off whatever the perf tier says. */
  shadowBlur: boolean;
  /** True swaps large gradient fills for solid bands (the practice lane). */
  flatFills: boolean;
  /** Most ripples alive at once. A ripple is a wide stroked circle that grows
   *  with the screen: without a GPU at 1920×1080, 22 of them were over a
   *  quarter of the frame (measured 2026-12-06). Ordinary playing stays under
   *  a dozen, so the lower caps only bite when notes pour in. */
  rippleCap: number;
}

export const QUALITY_LEVELS: readonly QualityLevelSpec[] = [
  { dprCap: Infinity, particleScale: 1, shadowBlur: true, flatFills: false, rippleCap: 64 },
  { dprCap: Infinity, particleScale: 0.6, shadowBlur: false, flatFills: true, rippleCap: 38 },
  { dprCap: 1.5, particleScale: 0.6, shadowBlur: false, flatFills: true, rippleCap: 38 },
  { dprCap: 1, particleScale: 0.35, shadowBlur: false, flatFills: true, rippleCap: 22 },
  { dprCap: 0.75, particleScale: 0.35, shadowBlur: false, flatFills: true, rippleCap: 16 },
  { dprCap: 0.5, particleScale: 0.25, shadowBlur: false, flatFills: true, rippleCap: 12 },
];

/** Where a device with no GPU starts on its first launch: glow off, bands,
 *  1× backing store. The governor takes it further down (or back up) from
 *  there; without this the first 15 seconds on such a machine are a slideshow
 *  while the governor walks down one level at a time. */
export const SOFTWARE_RENDERER_START_LEVEL = 3;

/** WebGL renderer strings of CPU rasterizers: Mesa llvmpipe / softpipe (Linux
 *  with no working driver), Chrome's SwiftShader, Microsoft Basic Render. */
const SOFTWARE_RENDERER_RE = /llvmpipe|softpipe|swiftshader|software|basic render/i;

/**
 * True when the browser draws without a GPU. Asked once, on a first launch
 * only (a stored level outranks it). No WebGL at all counts as software: the
 * browser refused the GPU. Any failure answers false — a wrong "yes" would
 * cost a capable device its glow until the governor steps back up.
 */
export function detectSoftwareRenderer(doc: Document | undefined = globalThis.document): boolean {
  try {
    // No WebGL in this runtime at all (a test DOM, a very old engine): there is
    // nothing to ask, which is different from the browser refusing a context.
    if (!doc || typeof WebGLRenderingContext === 'undefined') return false;
    const gl = doc.createElement('canvas').getContext('webgl') as WebGLRenderingContext | null;
    if (!gl) return true;
    const ext = gl.getExtension('WEBGL_debug_renderer_info');
    const name = String(
      (ext && gl.getParameter(ext.UNMASKED_RENDERER_WEBGL)) || gl.getParameter(gl.RENDERER) || ''
    );
    gl.getExtension('WEBGL_lose_context')?.loseContext();
    return SOFTWARE_RENDERER_RE.test(name);
  } catch {
    return false;
  }
}

/** Remembers the level a slow device settled at, so the next launch starts
 *  there instead of stuttering for the seconds it takes to re-learn it. */
export const QUALITY_STORAGE_KEY = 'pianoViz_renderQuality';

type Listener = (spec: QualityLevelSpec, level: number) => void;

const listeners = new Set<Listener>();
let governor: QualityGovernor | null = null;
let level = 0;

/** The stored level, or null when this device has never settled on one. */
function readStoredLevel(): number | null {
  try {
    const text = localStorage.getItem(QUALITY_STORAGE_KEY);
    if (text === null) return null;
    const raw = Number(text);
    return Number.isInteger(raw) && raw >= 0 && raw < QUALITY_LEVELS.length ? raw : null;
  } catch {
    return null;
  }
}

function storeLevel(next: number): void {
  try {
    // 0 is stored too: "measured, and full quality holds" is an answer, and it
    // stops the no-GPU guess from being asked again on every launch.
    localStorage.setItem(QUALITY_STORAGE_KEY, String(next));
  } catch {
    /* private mode: the level is simply re-learned next launch */
  }
}

function ensureGovernor(): QualityGovernor {
  if (governor) return governor;
  level = readStoredLevel() ?? (detectSoftwareRenderer() ? SOFTWARE_RENDERER_START_LEVEL : 0);
  governor = createQualityGovernor({
    maxLevel: QUALITY_LEVELS.length - 1,
    initialLevel: level,
    onChange: (next, previous) => {
      level = next;
      storeLevel(next);
      console.log('[PERF] render quality ' + previous + ' → ' + next);
      const spec = QUALITY_LEVELS[next];
      for (const fn of listeners) {
        try {
          fn(spec, next);
        } catch (e) {
          console.warn('[PERF] quality listener failed:', (e as Error)?.message);
        }
      }
    },
  });
  return governor;
}

/** One drawn frame's wall-clock duration in ms. Hot path: no allocation. */
export function recordFrame(dtMs: number): void {
  ensureGovernor().record(dtMs);
}

export function getQualityLevel(): number {
  ensureGovernor();
  return level;
}

export function getQualitySpec(): QualityLevelSpec {
  ensureGovernor();
  return QUALITY_LEVELS[level];
}

/** Called with the new spec on every level change. Returns an unsubscribe. */
export function onQualityChange(fn: Listener): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

/** Test hook: forget the governor, the level and every listener. */
export function resetRenderQualityForTests(): void {
  governor = null;
  level = 0;
  listeners.clear();
}
