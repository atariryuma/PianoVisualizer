# Score, lane and cursor

> Background and history for a rule summarised in
> [`CLAUDE.md`](../../CLAUDE.md). The rules there are binding; this file
> explains why they exist and how they were found. Moved here verbatim on
> 2026-12-05.

## "Printed = playable" — note extraction (2026-07-25)

**One property decides whether a note is required: `print-object`. Never the
engraving size.** `osmd-init.ts` renders with `drawHiddenNotes:false`, so what
the learner sees is exactly the set of notes with `PrintObject !== false` — and
[`note-extractor.ts`](../../packages/web/src/score/note-extractor.ts) must ask
for that same set. Grace notes are the single deliberate exception (below).

It used to skip on OSMD's `IsCueNote` instead, and had no `PrintObject` check at
all, which broke the invariant in **both** directions:

- **Printed notes were dropped.** OSMD's `getCueNoteAndNoteTypeXml` folds
  `<cue/>` (a genuine reference cue) and `<type size="cue">` (pure engraving —
  "set this small") into one boolean. Cadenzas are engraved small, so whole
  printed passages never reached the lane, the ghost, or scoring: **La
  Campanella bars 75-87 / 103-105 — the entire right-hand run** (31 notes in bar
  75 alone, the left hand playing on alone underneath), **Liebestraum's two
  cadenzas** (bars 25-26, 60-62), Moonlight iii, BWV 847. In a piano-solo score
  `<cue/>` is essentially always the engraver meaning "small note" anyway, so
  cue-ness carries no signal here at all.
- **Unprinted notes were required.** MuseScore hides playback-only realizations
  behind the printed symbol — **K.545 bar 15 hides `A5 G5 A5 G5 A5 G5` behind a
  printed `tr`**, Clair de lune hides tie-continuation duplicates. The learner
  was being asked for notes that appear nowhere on the score.

Measured over the shipped library: **+747 printed notes restored, −404 unprinted
notes removed, across 13 of 59 scores** (Liebestraum +354/−32, La Campanella
+341/−10, K.545 −184, Clair de lune −64, alla_turca −30).

**Grace notes stay excluded** — displayed, never required. That is the
assessment-app convention (SmartMusic does not assess grace notes, trills or
other ornaments), and today it is also the only correct choice: OSMD gives every
grace voice entry the **same timestamp as its main note**. Measured across the
library (alla_turca 282 grace entries, gnossienne 100, nocturne 19, fur_elise
3): 100 % collide, 0 % get a distinct timestamp. Extracting them as-is would
stack acciaccatura + main note into one chord to be struck simultaneously. Doing
it properly needs performance-practice time-stealing (shorten the main note,
offset each grace) — a separate change, not a flag flip. `score-timing.ts`
excludes grace from the measure clock for the same reason, so the two stay
symmetric.

`GNotesUnderCursor()` honours OSMD's `SkipInvisibleNotes`, so
`osmd-cursor.highlightCurrentNotes` cannot reveal a hidden note by painting it
(verified: 0 hidden notes returned over full cursor walks of alla_turca and
K.545). No change was needed there.

## Falling-notes lane + sheet-panel default (2026-07-22)

The practice falling-notes lane
([`render/lane.ts`](../../packages/core/src/render/lane.ts)) spawns notes at the
**top of the lane region** and drops them to the hit line. `laneTop` is `50`
when the OSMD sheet panel is hidden (full-height, game-like — notes fall from
the top of the screen), but jumps to **below the score**
(`cachedOsmdRect.bottom + 12`) when the panel is visible, which squeezes the
lane into a short strip and makes notes appear to start mid-screen. The lane
keys off the panel's `.visible` class (`osmdContainerVisible`), not the
element's layout box (the panel is opacity-hidden, so it always has a rect).

**So the sheet panel is OFF by default during practice** (`prefs.showScore`,
default `false`) — the game-like full-height lane is the default experience. The
📜 top-bar button (`ptbToggleOsmd`) toggles it and **persists the choice**
(`setShowScorePref` → `prefs.showScore` + `savePrefs`; survives sanitize via the
accept-list). Turning it on trades lane height for a reading aid; the lane
re-reads the class next frame (no relayout). `start-practice-section` applies
the pref at each section start. (Same commit also added `showScore` +
`welcomeDismissed` to the prefs accept-list — the latter was written but dropped
on load, so the first-run welcome had been re-appearing every session.)

## Score-follow controller (OSMD cursor)

OSMD's built-in `followCursor` is **OFF**;
[`packages/web/src/score/osmd-cursor.ts`](../../packages/web/src/score/osmd-cursor.ts)
drives the fixed `#osmdContainer` scrollTop directly. The controller (`v10`,
2026-05-12) uses a small **"reveal active region"** policy — scroll only when
the active note region leaves a safe reading band, with guards to avoid the
oscillation that earlier scrollIntoView-based attempts (v1-v4) hit on dense
passages:

- **Safe band**: top/bottom margin ≈ 14% of panel height (≥32px), so a cursor
  that's already comfortably visible doesn't trigger scroll.
- **Hysteresis 48px**: focusY must leave the band by this much before an
  `active-outside-safe` scroll fires.
- **Active-scroll cooldown 120ms**: within-system reveal scrolls throttle to
  prevent micro-thrashing.
- **Same-system reversal guard 450ms**: tall chords/beams whose active region
  toggles top/bottom can otherwise yank the panel up-down-up.
- **`belowFocus` correction**: `planPanelScroll` subtracts the active-region's
  extent below focusY from `safeBottom` so the staff bottom always lands inside
  the viewport, not 28px below.
- **Layout-graph chain**: system-change detection walks
  `GraphicalMusicSheet.MeasureList[m][0].parentMusicSystem.Id` — the same path
  OSMD's own `Cursor.update` uses internally.
- **`[CURSOR-SCROLL v10]` + `[DIAG-CURSORPOS]` diag logs**: forwarded to
  `server.log` via the remote-log gate so the in-the-wild scroll cadence stays
  inspectable (event / reason / panel + safe band + focusY / delta).

## Custom cursor overlay (SVG ground truth, 2026-05-13)

OSMD's native yellow cursor element is **hidden** and we paint our own gold
overlay (`rgba(255, 215, 0, 0.30)`) from the rendered SVG's bounding rects.
Rationale: OSMD positions its cursor from
`MusicSystem.PositionAndShape.AbsolutePosition.y + StaffLine[0].RelativePosition.y`,
but on scores with `<octave-shift>` brackets — especially nested ones
(`size="8"` plus `size="15"` plus multi-channel `number="N"`) — OSMD reserves
bracket-padding space in the system's bounding box but the renderer doesn't
shift the staff lines down by that amount. Result: the cursor lands 200–328 px
below the actual staff, drift growing as the score progresses (verified on
Liszt's _La Campanella_, 78 octave-shifts, head_dy −232 → −328 px over 56 s).

The fix mirrors **Verovio's "DOM is the source of truth" pattern** + OSMD's own
recommended approach (`graphicalNote.getSVGGElement().getBoundingClientRect()`):

- **Hide OSMD's native cursor**: `cursor.cursorElement.style.opacity = '0'` (the
  iterator still advances, only the visible bar is replaced).
- **Paint a `<div>` overlay**: lazy-created child of `#osmdContainer`,
  `position: absolute`, gold tint, no pointer events. Scrolls naturally with the
  score content because it lives inside the scrollable container.
- **X range from notes**: union of `noteToViewportRect()` over
  `GNotesUnderCursor()` — already correct in the SVG even when OSMD's data model
  is off.
- **Y range from stave path elements (stable-height, 2026-05-13)**: walk up from
  each note's `<g>` to find ancestors with VexFlow `.vf-stave` children, filter
  by horizontal overlap with the note (so only the current system contributes),
  union those Y ranges. **Y does NOT extend to noteheads** — the first iteration
  unioned with notes and made the bar pulse 120 → 460 px per cursor advance
  (note `<g>` bounding rects include stems, beams, and ledger lines that spread
  far from the staff). Pink notehead paint (`highlightCurrentNotes`) covers the
  actual sounding notes; the gold bar marks "the staff is here, look at this
  measure." Matches Soundslice's "Wide rectangle" cursor + OSMD's native type=1
  intent. Falls back to notes' Y when no `.vf-stave` is found (happy-dom tests,
  partial-load fixtures).
- **`[DIAG-OVERLAY]` log (every 16 paints)**: overlayTop/Left/W/H +
  overlayScreenTop/Bot + staffTop/Bot + panelTop/Bot + clippedAbove/Below.
  `clippedAbove`/`clippedBelow` measure overlay-vs-panel fit objectively — 0/0
  means the bar fits cleanly, anything else means the system is too tall for the
  panel and the user sees a partial view.
- **ResizeObserver self-attached**: the overlay re-paints on container resize
  (font load, orientation flip, OSMD re-render) without the shell wiring up
  anything. happy-dom / older Safari without ResizeObserver still get paint-
  on-cursor-change behavior.
- **Public `repaintCustomCursor()` API**: for callers (settings panel zoom,
  manual scroll) that need to nudge the overlay without advancing the cursor.

The previous `stretchCursorToNotes` approach (extending OSMD's native cursor's
`style.top` / `style.height`) was retired on 2026-05-12 because OSMD resets
`style.top` on each `cursor.update()` but not `style.height`, leading to
unbounded growth (production log: 130 → 12061 px over 2 min). The custom-
overlay approach owns its own element entirely, so this class of bug cannot
recur.

## Tab visibility + clock freeze

[`packages/web/src/practice/practice-visibility.ts`](../../packages/web/src/practice/practice-visibility.ts)
freezes the practice clock and pauses `Tone.Transport` on
`visibilitychange→hidden`, then rebases `startAudioTime` on
`visibilitychange→visible` so the cursor doesn't jump forward when the tab
returns. Without it, Tone's Web Audio Transport keeps advancing while the rAF
loop is throttled and the cursor catches up multiple pages at once (production
log showed a 20,837px first-scroll after ~10min of background). Verified working
in `server.log`: `[PRACTICE-VISIBILITY] hidden freeze {"elapsedMs":4858,...}`
followed by a matching resume after the user came back.

## Multi-part scores — backing-part playback（おともパート, 2026-07-19）

Multi-part MusicXML (e.g. P1=Voice + P2=Piano 歌+伴奏譜) auto-splits into "your
part" and "backing parts" at extraction time — the SmartMusic My
Part/Accompaniment model, deliberately without a mixer UI (kid-simple):

- **Part classification**: `pickPracticeStaffPlan`
  ([note-extractor.ts](../../packages/web/src/score/note-extractor.ts)) reads
  `osmd.Sheet.Instruments` and scores each part (2 staves +4, keyboard-ish name
  +2, GM program 1–8 +2). Best keyboard-ish part = practice part (hand from
  staff order **within** that part); all other parts = backing. No keyboard-ish
  part or single-part score → everything is practice (legacy behavior, zero
  regression).
- **Data**: backing notes live in `song.backingNotes` (tie-merged separately,
  repeat-expanded via the same playback order). They never enter
  `practice.sectionNotes`, the lane, scoring, or progress counts.
- **Playback**: `buildBackingNotes(sectionIdx | null)` (section-notes.ts) builds
  the timeline (same tempo scaling + count-in anchor as practice notes;
  full-song mode shares `fullSongAnchorSec` so a vocal pickup before the piano
  shifts both timelines consistently). `scheduleSectionPlayback` plays it on a
  dedicated `melody` PolySynth (soft sine, -17dB ≈ 70% of the ghost piano) in
  **listen AND rhythm** modes, independent of the ghost toggle — the kid plays
  the piano part, the app sings the melody. Guided (wait) mode has no transport,
  so no backing there. Voice timbre is piano-family on purpose: GM 53/54 synth
  voices sound worse than a clean pitched tone (SmartMusic precedent).
- **Extraction invariants**: the extraction walk temporarily sets
  `EngravingRules.CursorIgnoreRepetitions = true` (restored in finally) so
  `|: :|` doesn't double-extract; tie ends are detected via `Tie.Notes[last]`
  (OSMD 1.9 has no `Tie.EndNote`).
- **Repeat structure is merged across parts PER MARKER KIND, not per part
  (2026-08-22).** `parsePlaybackOrderFromXml` reads the practice part
  (`getPracticePartIndex`), and structural markers apply to the whole score —
  but WHICH part carries them depends on the kind: `<barline><repeat/>` is
  written on every part, while a volta bracket `<ending>` is engraved on the TOP
  part only. The old fallback swapped the whole part when the selected one had
  no markers at all, so the mixed case fell through the hole: a Lied's piano
  part has the repeat signs, therefore "has markers", therefore no fallback,
  therefore **not one `<ending>` in the playback order** — the repeat is taken
  but the 1st ending is never skipped on the second pass. Measured on the
  shipped library: Schubert 「ます」 replayed bar 25, 「セレナーデ」 replayed
  bars 28-36. OSMD draws the top part's brackets, so the player could SEE 1./2.
  on the score while the lane and the scorer ignored them. `MARKER_KINDS`
  (`ending` / `repeat` / `jump`) is now the merge unit: a kind the selected part
  lacks entirely is copied in from the first other part that has it, and a donor
  whose measure count differs is refused (a bar-indexed copy would stamp the
  volta onto unrelated bars). Applies in both directions — the old
  `partIdx !== 0` guard was an implementation artifact, not a musical rule.
