// Where things were actually drawn: viewport rectangles read from the rendered
// SVG. osmd-cursor positions its overlay and its scrolling from these instead
// of OSMD's data model, which is off by hundreds of pixels on scores with
// nested octave-shift brackets (see osmd-cursor.ts).
//
// Pure functions of the DOM: no state, no OSMD instance.

import type { OsmdGraphicalNote, RectLike } from './osmd-cursor-types';

/** Maximum number of ancestor walk-up steps when searching for a
 *  parent SVG group that contains stave path elements. 8 covers every
 *  layout VexFlow has shipped (note → voice → stave → system → page). */
const STAVE_LOOKUP_MAX_DEPTH = 8;

/** VexFlow stave selector — `.vf-stave` is the class VexFlow 4.x + 5.x put
 *  on the per-staff group element. Bare class selector is intentional (it
 *  walks the element's actual class list, immune to substring collisions
 *  like `class="vf-stavenote"` on note groups, which is critical because
 *  note groups are siblings of the stave under the system group). */
const STAVE_SELECTOR = '.vf-stave';

/** Grouping tolerance when unioning `.vf-stave` elements of the current
 *  system. Tight enough to exclude neighbouring systems (centre-to-centre
 *  typically ≥150px) but loose enough to catch a normal grand staff
 *  (treble-bass midpoint distance ~50-70px). */
const STAFF_Y_PROXIMITY_PX = 100;

/** Reject staff-range heights below this — values smaller than a single
 *  full staff (~12px) signal a partial SVG render; fall back to the
 *  notes' Y range so the overlay doesn't paint a wisp of a bar. */
export const MIN_STAFF_RANGE_PX = 24;

export function noteToViewportRectUncached(note: OsmdGraphicalNote): RectLike | null {
  let g: SVGGElement | null | undefined;
  try {
    g = typeof note?.getSVGGElement === 'function' ? note.getSVGGElement() : null;
  } catch {
    return null;
  }
  if (!g) return null;

  const explicitHead = Array.from(
    g.querySelectorAll<SVGGraphicsElement>(
      '[class*="notehead" i], [id*="notehead" i], [data-name*="notehead" i], [class*="head" i], [id*="head" i]'
    )
  );
  const headPaths =
    explicitHead.length > 0 ? explicitHead : inferCompactNoteGlyphs(g.querySelectorAll('path'));
  let rect: RectLike | null = null;
  for (const path of headPaths) {
    const pathRect = safeRect(path);
    if (!pathRect) continue;
    rect = rect ? unionRects(rect, pathRect) : pathRect;
  }
  return rect ?? safeRect(g);
}

export function inferCompactNoteGlyphs(
  paths: NodeListOf<SVGGraphicsElement>
): SVGGraphicsElement[] {
  const candidates = Array.from(paths).filter((path) => {
    const r = safeRect(path);
    if (!r) return false;
    const w = Math.max(0, (r.right ?? 0) - (r.left ?? 0));
    const h = Math.max(0, r.bottom - r.top);
    if (w < 3 || h < 3) return false;
    if (w > 80 || h > 80) return false;
    const aspect = Math.max(w / h, h / w);
    return aspect <= 8;
  });
  return candidates.length > 0 ? candidates : Array.from(paths).slice(0, 1);
}

export function safeRect(el: Element | undefined | null): RectLike | null {
  try {
    const r = el?.getBoundingClientRect?.();
    if (!r || !Number.isFinite(r.top) || !Number.isFinite(r.bottom)) return null;
    return { top: r.top, bottom: r.bottom, left: r.left, right: r.right };
  } catch {
    return null;
  }
}

export function unionRects(a: RectLike, b: RectLike): RectLike {
  return {
    top: Math.min(a.top, b.top),
    bottom: Math.max(a.bottom, b.bottom),
    left: Math.min(a.left ?? 0, b.left ?? 0),
    right: Math.max(a.right ?? 0, b.right ?? 0),
  };
}

/** Find the Y range (top/bottom) of the staff system the given notes
 *  are rendered on, using the actual SVG bounding rects of VexFlow's
 *  stave path elements as ground truth.
 *
 *  This is the core of the OSMD-bug workaround: instead of trusting
 *  `MusicSystem.PositionAndShape.AbsolutePosition.y` (which is off
 *  by hundreds of pixels on scores with nested octave-shifts), we
 *  read where the stave was actually drawn in the SVG. Returns null
 *  on any failure — callers fall back to the notes' own Y range.
 *
 *  Algorithm (2026-05-13 revision — system-stable + notehead-anchor):
 *    1. Walk up from a note's `<g>` collecting the LARGEST set of
 *       `.vf-stave` descendants found at any ancestor level. VexFlow
 *       creates one `.vf-stave` per measure per staff, so a measure-
 *       level ancestor sees only this measure's staves while a
 *       system-level ancestor sees all measures' staves — we want
 *       the broader set so two adjacent measures in the same system
 *       pick the SAME stave union (the previous X-overlap filter
 *       picked different staves per measure → 27px height drift
 *       within a single system, server.log 2026-05-13 08:47).
 *    2. Use the **notehead's** Y midpoint (from `noteToViewportRect`,
 *       which picks the notehead path specifically) as the anchor
 *       point — NOT the note `<g>` bounding box, because that <g>
 *       includes stems, beams, and ledger lines that can extend
 *       hundreds of pixels from the staff. For octave-shift-padded
 *       passages a `<g>` midpoint can land between two systems and
 *       pick the wrong anchor stave → wrong system identified →
 *       drift across measures in the same system (server.log
 *       2026-05-13 09:03, sysIdx=5 m=14→15 drifted 125→138 px).
 *       The notehead is always on or one-staff-spacing from the
 *       actual staff, making it a reliable anchor.
 *    3. Find the stave whose Y midpoint is closest to the notehead.
 *    4. Union all staves within ±STAFF_Y_PROXIMITY_PX of that
 *       anchor's Y midpoint — that's the current system row.
 *       Neighbouring systems are filtered out by distance. */
export function findStaffSystemYRange(
  notes: OsmdGraphicalNote[],
  /** The notehead rectangle for a note. The caller passes its per-paint
   *  memoized lookup, so one paint measures each note once. */
  noteToViewportRect: (note: OsmdGraphicalNote) => RectLike | null = noteToViewportRectUncached
): RectLike | null {
  for (const note of notes) {
    let g: SVGGElement | null = null;
    try {
      g = typeof note?.getSVGGElement === 'function' ? note.getSVGGElement() : null;
    } catch {
      continue;
    }
    if (!g) continue;
    // Prefer the notehead position for anchor selection — it's stable
    // and always near the actual staff. Fall back to the <g> rect
    // only when the notehead can't be isolated (rests / partial
    // renders), accepting some imprecision in that edge case.
    const noteHeadRect = noteToViewportRect(note) ?? safeRect(g);
    if (!noteHeadRect) continue;

    // Walk up to the highest ancestor with stave descendants. Keep
    // the LARGEST collection encountered so we have all of the
    // system's staves (not just the current measure's).
    let parent: Element | null = g.parentElement;
    let bestStaves: Element[] = [];
    for (let i = 0; i < STAVE_LOOKUP_MAX_DEPTH && parent; i++) {
      try {
        const found = parent.querySelectorAll(STAVE_SELECTOR);
        if (found.length > bestStaves.length) {
          bestStaves = Array.from(found);
        }
      } catch {
        /* invalid selector on this browser — bail */
        break;
      }
      // R2-1: svg ルートに達したら打ち切り — stave は svg 内にしか存在
      // しないので、それより上の div を querySelectorAll しても結果は
      // 同一のまま全譜面スキャンを繰り返すだけ。
      if (parent.tagName && parent.tagName.toLowerCase() === 'svg') break;
      parent = parent.parentElement;
    }
    if (bestStaves.length === 0) continue;

    // Find the stave whose Y midpoint is closest to the notehead's Y —
    // that's our system anchor. Notehead Y is always inside or one-
    // staff-spacing from the staff, so the closest stave is reliably
    // the current system's.
    const headYMid = (noteHeadRect.top + noteHeadRect.bottom) / 2;
    let anchorYMid = NaN;
    let anchorDist = Infinity;
    const staveRects: RectLike[] = [];
    for (const stave of bestStaves) {
      const sr = safeRect(stave);
      if (!sr) continue;
      staveRects.push(sr);
      const sYMid = (sr.top + sr.bottom) / 2;
      const dist = Math.abs(sYMid - headYMid);
      if (dist < anchorDist) {
        anchorDist = dist;
        anchorYMid = sYMid;
      }
    }
    if (!Number.isFinite(anchorYMid)) continue;

    // Union all staves within Y_PROXIMITY of the anchor — that's the
    // current system row. Identical for every measure in that row.
    let top = Infinity;
    let bottom = -Infinity;
    for (const sr of staveRects) {
      const sYMid = (sr.top + sr.bottom) / 2;
      if (Math.abs(sYMid - anchorYMid) > STAFF_Y_PROXIMITY_PX) continue;
      if (sr.top < top) top = sr.top;
      if (sr.bottom > bottom) bottom = sr.bottom;
    }
    if (Number.isFinite(top) && Number.isFinite(bottom) && bottom > top) {
      return { top, bottom, left: noteHeadRect.left, right: noteHeadRect.right };
    }
  }
  return null;
}
