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
//   1  no shadowBlur glow, smaller particle pool             (glow is the single
//      most expensive canvas-2D operation; text and tiles are untouched)
//   2  backing store capped at 1.5× CSS pixels               (fill-rate: a 2×
//      canvas is 1.8× the pixels of a 1.5× one)
//   3  backing store at 1× CSS pixels, particle pool halved again
//
// A module-level singleton on purpose: there is exactly one play canvas, and
// threading this through shell-bootstrap would add three more deps bags to the
// composition root for a value with one owner.

import { createQualityGovernor, type QualityGovernor } from './quality-governor';

export interface QualityLevelSpec {
  /** Upper bound on canvas backing-store scale (device pixels per CSS pixel). */
  dprCap: number;
  /** Multiplier on the perf tier's particle caps and ambient spawn rate. */
  particleScale: number;
  /** False forces shadowBlur off whatever the perf tier says. */
  shadowBlur: boolean;
}

export const QUALITY_LEVELS: readonly QualityLevelSpec[] = [
  { dprCap: Infinity, particleScale: 1, shadowBlur: true },
  { dprCap: Infinity, particleScale: 0.6, shadowBlur: false },
  { dprCap: 1.5, particleScale: 0.6, shadowBlur: false },
  { dprCap: 1, particleScale: 0.35, shadowBlur: false },
];

/** Remembers the level a slow device settled at, so the next launch starts
 *  there instead of stuttering for the seconds it takes to re-learn it. */
export const QUALITY_STORAGE_KEY = 'pianoViz_renderQuality';

type Listener = (spec: QualityLevelSpec, level: number) => void;

const listeners = new Set<Listener>();
let governor: QualityGovernor | null = null;
let level = 0;

function readStoredLevel(): number {
  try {
    const raw = Number(localStorage.getItem(QUALITY_STORAGE_KEY));
    return Number.isInteger(raw) && raw > 0 && raw < QUALITY_LEVELS.length ? raw : 0;
  } catch {
    return 0;
  }
}

function storeLevel(next: number): void {
  try {
    if (next > 0) localStorage.setItem(QUALITY_STORAGE_KEY, String(next));
    else localStorage.removeItem(QUALITY_STORAGE_KEY);
  } catch {
    /* private mode: the level is simply re-learned next launch */
  }
}

function ensureGovernor(): QualityGovernor {
  if (governor) return governor;
  level = readStoredLevel();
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
