# Touch model

> Background and history for a rule summarised in
> [`CLAUDE.md`](../../CLAUDE.md). The rules there are binding; this file
> explains why they exist and how they were found. Moved here verbatim on
> 2026-12-05.

## Touch model (2026-07-25) — read this before touching gesture CSS

The app is finger-first on iPad, so three rules hold everywhere:

- **The `touch-action` policy has FOUR tiers, and the last is defined by WHO
  OWNS THE GESTURE — not by what kind of element it is.** `pan-x pan-y` on
  `html, body` → `pan-y` on each scroll container → **`manipulation` on every
  tap-only control** → **`none` on every element whose gesture WE implement in
  JS** (`#canvas`, `.settings-slider`, `#calibrateBtn.is-tapping`).

  Tier 3 was missing at first, and that is what made controls inside a scrolling
  panel feel sluggish: with only the inherited `pan-y`, every press on a button
  is also a candidate pan gesture, so WebKit waits to see whether the finger is
  starting a scroll before dispatching the tap.

  Tier 4 is the one that keeps being got wrong, because the obvious taxonomy
  ("what kind of control is this?") is the wrong one. The settings sliders broke
  three separate times on it:
  1. **`none` while the BROWSER still owned the drag** → undraggable. A range
     input's drag is a browser behaviour; `none` disables it.
  2. **native appearance, so the browser owned it again** → inherited iOS's rule
     that you must grab the THUMB (tapping the track does nothing, and with a
     `step` a drag beginning off the thumb does nothing —
     angular/components#27316, twbs/bootstrap#31241). On the volume rows, value
     100 with the thumb pinned right, the only live pixels were at the far
     right.
  3. **`manipulation` once JS owned it** → `manipulation` still permits PANNING,
     so the instant the finger moved WebKit claimed the touch for a scroll,
     fired `pointercancel`, and stopped delivering `pointermove`. A tap worked;
     a drag never did.

  The rule: if a JS handler implements the drag, the element is tier 4. If the
  browser implements it, it must not be.

- **Sliders: `slider-control.ts` owns the gesture, the `<input type=range>` owns
  the value.** Material's slider spec and the W3C slider pattern both say a
  press anywhere on the track moves the thumb — iOS is the deviation, which is
  why `range-touch` and friends exist. The input stays the value model and the
  accessibility surface (keyboard, VoiceOver, form semantics); JS decides the
  value from pointer events and dispatches real `input`/`change`, so the
  persistence path is untouched. It `preventDefault()`s the browser's own drag —
  two models disagree by the half-thumb inset and a drag oscillates between them
  — and restores focus explicitly, since preventDefault also cancels it.
  Geometry still matters independently: the element BOX must be `--tap-min` (a
  range input is hit-tested on its box, never on its painted thumb — the box was
  6 px against a 28 px thumb) and the thumb must not overflow it (it overflowed
  by 11 px into the value read-out above).
- **`touch-action` is `pan-x pan-y` on `html, body`, `none` only on `#canvas`.**
  It used to be `none` on `html, body`. `touch-action` is intersected down the
  **whole ancestor chain**, so that single declaration disabled touch panning in
  every nested scroll container (`.settings-card`, `.song-card`, `.result-card`,
  `.journal-card`, `#osmdContainer`, `#addSongLibraryList` — all
  `overflow-y: auto`). A swipe in a long panel did nothing, and because a moved
  touch never synthesizes a `click`, the lift didn't register as a tap either —
  the app's "taps sometimes do nothing" bug. `pan-x pan-y` still excludes BOTH
  pinch-zoom and double-tap-zoom (neither is a pan), so "never zoom the whole
  app" is unchanged; the play surface opts out again on `#canvas`. Each scroller
  also re-declares `touch-action: pan-y; overscroll-behavior: contain`. **Never
  re-introduce `touch-action: none` on an ancestor of a scroller.**
- **The top-right corner stack is DERIVED, not hand-computed.** Four fixed
  elements share that band (`#themeBar`, `#playTime`, `#questDisplay`, and the
  centered `#qualityScore`) and nothing in CSS relates them, so each one used to
  carry its own `max(Npx, calc(var(--safe-top) + Mpx))` with the ⚙/🏠 bar's 32
  px height baked into the number. Raising those buttons to the 44 px floor
  therefore pushed the bar's bottom edge down THROUGH the two rows below it —
  the free-play timer rendered inside the 🏠 button. The rows are now
  `--stack-row1..4` in `:root`, each derived from the row above plus that row's
  own height (row 2 = row 1 + `--tap-min` + gap), so a control changing size
  moves the stack instead of overlapping it.
  [`corner-stack.test.ts`](../../packages/web/tests/contracts/corner-stack.test.ts)
  fails on any literal `top` in those four rules.
- **44 CSS px is the tap-target floor** (iOS HIG). Controls used to be sized
  from their text — `#practiceTopBar .ptb-icon-btn` was ~24 px, and ~15 px under
  the ≤520 px media query; `#settingsBtn` / `#homeBtn` were 32 px. One block at
  the end of the cascade — `styles/touch.css`, the last part `app.css` imports
  ("Minimum touch targets") — holds every hand-operated control to the floor, so
  it wins over the text-derived paddings above at equal specificity. Small
  controls that must stay visually small (`.opt-toggle`) keep their size and
  grow an invisible 44 px hit area via `::before` (`::after` is the knob).
- **The practice top bar wraps, never clips.** It was `flex-wrap: nowrap` +
  `overflow: hidden` under 520 px, so the pill silently amputated whatever
  didn't fit (on a portrait phone: the ↻ and ✕) — invisible AND untappable. Now
  the text read-outs shrink (`min-width: 0` + ellipsis), the buttons are
  `flex-shrink: 0`, and the row wraps. Safe because the topBar bottom is
  measured at runtime into `--top-cluster-bottom`, which OSMD reads.

Press feedback lives in
[`touch-feedback.ts`](../../packages/web/src/ui/touch-feedback.ts):

- `installTouchFeedback()` — one empty **passive** `touchstart` listener on the
  document. WebKit only applies `:active` to elements with a touch handler in
  their ancestry, and every control sets
  `-webkit-tap-highlight-color: transparent`, so without this a tap produced
  literally no visual response. Passive matters: a non-passive document-level
  touch listener opts the page out of WebKit's fast-tap path (same reason
  `installNoZoomGuards` is web-only — see main.ts).
- `setButtonBusy(btn, busy)` → `.is-busy` (dim + `pointer-events: none`) for
  controls that `await` something slow. Wired on the song-panel ▶ Start, whose
  chain is audio init + score load + OSMD render — seconds on a cold start, and
  previously indistinguishable from a dropped tap.
