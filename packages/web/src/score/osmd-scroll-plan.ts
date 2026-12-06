// How far the score panel should scroll to keep the cursor readable: a safe
// band with hysteresis, centring on a system change, and a capped nudge inside
// a system. Pure arithmetic on rectangles; osmd-cursor decides WHEN to scroll
// (cooldown, reversal guard) and performs it.

import { clamp } from '@piano/core';
import type { RectLike } from './osmd-cursor-types';

const SAFE_MARGIN_RATIO = 0.14;

const SAFE_MARGIN_MIN_PX = 32;

const SCROLL_HYSTERESIS_PX = 48;

const MAX_ACTIVE_SCROLL_DELTA_PX = 120;

/** Where to anchor the active region's vertical center on a "fire"
 *  event (first-scroll / system-change). 0.5 = exact panel center —
 *  whatever-sized active region (short notehead, tall grand staff,
 *  chord cluster with ledger lines) lands centered in the panel. This
 *  is more flexible than a fixed-ratio focusY landing because it
 *  adapts to the actual height of what's being shown: a single staff
 *  system gets equal breathing room above and below; a tall grand
 *  staff naturally uses more of the panel without clipping top or
 *  bottom. */
const FIRE_TARGET_RATIO = 0.5;

export type ScrollReason =
  | 'first-scroll'
  | 'system-change'
  | 'active-outside-safe'
  | 'inside-safe'
  | 'throttled'
  | 'reversal-guard';

export function scorePanelMargins(scroller: HTMLElement): { top: number; bottom: number } {
  const h = scroller.clientHeight || 0;
  const margin = Math.max(SAFE_MARGIN_MIN_PX, Math.round(h * SAFE_MARGIN_RATIO));
  return { top: margin, bottom: margin };
}

export interface ScrollMetrics {
  panelTop: number;
  panelBottom: number;
  safeTop: number;
  safeBottom: number;
  activeTop: number;
  activeBottom: number;
  focusY: number;
  outside: boolean;
}

export interface ScrollPlan {
  delta: number;
  absDelta: number;
  nextScrollTop: number;
}

export function measureSafePanel(
  scroller: HTMLElement,
  panelRect: RectLike,
  activeRect: RectLike
): ScrollMetrics {
  const margin = scorePanelMargins(scroller);
  const safeTop = panelRect.top + margin.top;
  const safeBottom = panelRect.bottom - margin.bottom;
  const focusY = activeFocusY(activeRect);
  return {
    panelTop: panelRect.top,
    panelBottom: panelRect.bottom,
    safeTop,
    safeBottom,
    activeTop: activeRect.top,
    activeBottom: activeRect.bottom,
    focusY,
    outside: focusY < safeTop - SCROLL_HYSTERESIS_PX || focusY > safeBottom + SCROLL_HYSTERESIS_PX,
  };
}

export function planPanelScroll(
  scroller: HTMLElement,
  metrics: ScrollMetrics,
  reason: ScrollReason
): ScrollPlan {
  let delta = 0;
  if (reason === 'first-scroll' || reason === 'system-change') {
    // Center the active region in the panel. Works whether the active
    // region is a single notehead, the cursor element spanning a staff,
    // or a tall chord with ledger lines on both sides. Pure
    // edge-of-safe-band landing (the within-system rule) sticks the
    // cursor too close to the panel top after big jumps (first-scroll
    // / repeat back-jumps); centering instead leaves breathing room
    // above (context: previous system or empty start padding) and
    // below (lookahead).
    //
    // If the active region is taller than the panel's safe band we
    // could clip, so fall back to pinning activeTop to safeTop in that
    // overflow case (preserves the top of the system, which is
    // typically more important than the bottom for reading).
    const panelHeight = metrics.panelBottom - metrics.panelTop;
    const safeHeight = metrics.safeBottom - metrics.safeTop;
    const activeHeight = metrics.activeBottom - metrics.activeTop;
    if (activeHeight > safeHeight) {
      delta = metrics.activeTop - metrics.safeTop;
    } else {
      const targetMid = metrics.panelTop + panelHeight * FIRE_TARGET_RATIO;
      const activeMid = (metrics.activeTop + metrics.activeBottom) / 2;
      delta = activeMid - targetMid;
    }
  } else {
    // Within-system reveals: minimum scroll to bring focusY back into
    // the safe band. The active region extends belowFocus pixels below
    // focusY (stem, ledger lines, lower staff), so shrink
    // effectiveSafeBottom so that when focusY lands there,
    // activeRect.bottom lands at safeBottom — keeping the entire staff
    // visible instead of clipping the bottom.
    const belowFocus = Math.max(0, metrics.activeBottom - metrics.focusY);
    const effectiveSafeBottom = Math.max(metrics.safeTop + 1, metrics.safeBottom - belowFocus);
    if (metrics.focusY < metrics.safeTop) {
      delta = metrics.focusY - metrics.safeTop;
    } else if (metrics.focusY > effectiveSafeBottom) {
      delta = metrics.focusY - effectiveSafeBottom;
    }
    if (reason === 'active-outside-safe') {
      delta = clamp(delta, -MAX_ACTIVE_SCROLL_DELTA_PX, MAX_ACTIVE_SCROLL_DELTA_PX);
    }
  }

  const nextScrollTop = Math.round(Math.max(0, scroller.scrollTop + delta));
  return {
    delta,
    absDelta: Math.abs(nextScrollTop - scroller.scrollTop),
    nextScrollTop,
  };
}

export function activeFocusY(rect: RectLike): number {
  const h = rect.bottom - rect.top;
  if (h <= 0) return rect.top;
  // For tall chords/beams/ledger groups, chase the reading point in
  // the upper half instead of trying to fit the entire vertical span.
  // That is how score readers avoid oscillating between top and bottom
  // of wide-range passages.
  return h > 96 ? rect.top + h * 0.42 : (rect.top + rect.bottom) / 2;
}
