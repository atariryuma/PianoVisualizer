// Adaptive render quality ("dynamic resolution scaling", the standard answer in
// games to "must hold frame rate on unknown hardware").
//
// PERF_TIER guesses a device class once at boot from core count / memory / UA.
// That guess is wrong in both directions on PCs: an 8-core laptop with a weak
// integrated GPU driving a 4K panel is classified `high`, and nothing ever
// corrected it. The governor measures instead: it watches real frame times and
// steps the render cost down ONLY while the frame budget is actually being
// missed, and never on a device that holds its frame rate. So on hardware that
// runs well today, the pixels are exactly what they were.
//
// Pure and allocation-free on the hot path: one `record(dtMs)` per drawn frame.
//
// Rules (each one closes a specific false positive):
//   - Judged per WINDOW (≈1 s of frames), on the share of slow frames, so one
//     long frame (score load, GC, a tab switch) can never trigger a step.
//   - A step down needs several consecutive bad windows; a step up needs a much
//     longer clean run (hysteresis), and a step up that fails is not retried:
//     the level is latched for the session instead of oscillating.
//   - A display that is merely CAPPED (iOS Low Power Mode and some battery
//     savers pin rAF to 30 fps) cannot be told from an overloaded one by frame
//     times alone: a device needing 25 ms per frame also presents a metronomic
//     33 ms. So the test is whether lowering quality HELPED. If the cheapest
//     level still shows the same tight, slow cadence, the cost was never ours:
//     full quality is restored and the governor stands down for the session,
//     rather than leaving the picture degraded for nothing.
//   - Gaps longer than `gapMs` are not frames (hidden tab, debugger) and are
//     ignored entirely.

export interface QualityGovernorOptions {
  /** Highest (cheapest) level. Level 0 is full quality. */
  maxLevel: number;
  /** Level to start at (a level learned in an earlier session). */
  initialLevel?: number;
  /** A frame longer than this missed the budget. 22 ms ≈ below 45 fps. */
  slowMs?: number;
  /** Window length in ms of accumulated frame time. */
  windowMs?: number;
  /** Share of slow frames that makes a window bad. */
  badRatio?: number;
  /** Share of slow frames at or below which a window is clean. */
  cleanRatio?: number;
  /** Consecutive bad windows before stepping down. */
  downWindows?: number;
  /** Consecutive clean windows before trying a step up. */
  upWindows?: number;
  /** A dt above this is a pause, not a frame. */
  gapMs?: number;
  onChange?: (level: number, previous: number) => void;
}

export interface QualityGovernor {
  /** Feed one drawn frame's duration. Returns the current level. */
  record(dtMs: number): number;
  getLevel(): number;
  /** True once the governor concluded the frame rate is capped by the display
   *  or the OS, restored full quality and stopped. Callers must not persist the
   *  level in that case. */
  isStoodDown(): boolean;
}

/** Share of a window's frames that must sit within ±CAP_TOLERANCE_MS of the
 *  window's mean interval for it to count as rate-capped rather than overloaded. */
const CAP_TIGHT_SHARE = 0.85;
const CAP_TOLERANCE_MS = 3;
/** Windows discarded right after a level change: reallocating the canvas
 *  backing store costs a frame or two that say nothing about the new level. */
const SETTLE_WINDOWS = 1;

export function createQualityGovernor(opts: QualityGovernorOptions): QualityGovernor {
  const slowMs = opts.slowMs ?? 22;
  const windowMs = opts.windowMs ?? 1000;
  const badRatio = opts.badRatio ?? 0.3;
  const cleanRatio = opts.cleanRatio ?? 0.03;
  const downWindows = opts.downWindows ?? 3;
  const upWindows = opts.upWindows ?? 30;
  const gapMs = opts.gapMs ?? 250;
  const maxLevel = Math.max(0, Math.floor(opts.maxLevel));

  let level = Math.min(maxLevel, Math.max(0, Math.floor(opts.initialLevel ?? 0)));
  /** Lowest level a step up may still reach. Raised when a step up fails. */
  let floor = 0;
  /** Set while the level just reached came from a step UP, to detect a failed one. */
  let probing = false;

  let frames = 0;
  let slow = 0;
  let sum = 0;
  let sumSq = 0;
  let elapsed = 0;
  let bad = 0;
  let clean = 0;
  let settle = 0;
  let cappedAtMax = 0;
  let stoodDown = false;
  /** Mean frame interval of the bad window that started the descent from level
   *  0: what "full quality" cost. -1 when the session did not start at 0. */
  let baselineMean = -1;

  function resetWindow(): void {
    frames = 0;
    slow = 0;
    sum = 0;
    sumSq = 0;
    elapsed = 0;
  }

  function setLevel(next: number, up: boolean): void {
    const previous = level;
    level = next;
    bad = 0;
    clean = 0;
    settle = SETTLE_WINDOWS;
    probing = up;
    opts.onChange?.(level, previous);
  }

  function closeWindow(): void {
    const mean = sum / frames;
    // Variance from the running sums. Tight clustering on a slow interval = a
    // refresh cap, not a device that cannot keep up.
    const variance = Math.max(0, sumSq / frames - mean * mean);
    const ratio = slow / frames;
    const capped =
      ratio >= CAP_TIGHT_SHARE &&
      Math.sqrt(variance) <= CAP_TOLERANCE_MS &&
      mean < slowMs * 2 + CAP_TOLERANCE_MS;
    resetWindow();

    if (settle > 0) {
      settle--;
      return;
    }
    if (ratio >= badRatio) {
      clean = 0;
      bad++;
      if (level >= maxLevel) {
        // Nothing left to shed. If the cadence is still slow AND metronomic,
        // at the SAME interval it had at full quality, shedding bought nothing:
        // this is a refresh cap. Give the quality back. (A weak device that
        // went from 20 fps to a steady 30 has a different interval, and stays.)
        const unchanged = baselineMean > 0 && Math.abs(mean - baselineMean) <= CAP_TOLERANCE_MS;
        cappedAtMax = capped && unchanged ? cappedAtMax + 1 : 0;
        if (cappedAtMax >= downWindows && maxLevel > 0) {
          stoodDown = true;
          setLevel(0, false);
        }
        return;
      }
      if (bad >= downWindows) {
        // A step up that immediately has to be undone is not tried again.
        if (probing) floor = level + 1;
        if (level === 0) baselineMean = mean;
        setLevel(level + 1, false);
      }
      return;
    }
    bad = 0;
    cappedAtMax = 0;
    if (ratio <= cleanRatio) {
      clean++;
      if (clean >= upWindows) {
        // Held for as long as it took to earn the step: no longer on probation.
        probing = false;
        if (level > floor) setLevel(level - 1, true);
        else clean = 0;
      }
    } else {
      clean = 0;
    }
  }

  return {
    record(dtMs) {
      if (stoodDown || !(dtMs > 0) || dtMs > gapMs) return level;
      frames++;
      sum += dtMs;
      sumSq += dtMs * dtMs;
      elapsed += dtMs;
      if (dtMs > slowMs) slow++;
      if (elapsed >= windowMs && frames >= 8) closeWindow();
      return level;
    },
    getLevel: () => level,
    isStoodDown: () => stoodDown,
  };
}
