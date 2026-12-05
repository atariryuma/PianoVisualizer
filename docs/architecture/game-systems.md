# Game systems and feedback

> Background and history for a rule summarised in
> [`CLAUDE.md`](../../CLAUDE.md). The rules there are binding; this file
> explains why they exist and how they were found. Moved here verbatim on
> 2026-12-05.

## Game Systems

- **Flow meter** (0–100): rises with good notes, decays during silence. Affected
  by combo, pitch stability, and quality score.
- **Combo**: consecutive notes within `COMBO_WINDOW_MS`. Drives encouragement
  tiers.
- **Stages**: 6 visual tiers
  (`Awakening → Blooming → Aurora → Cosmos → Radiance → Legend`) triggered by
  flow thresholds.
- **Quality scoring**: rhythm regularity (IOI coefficient of variation) +
  dynamics variation + pitch stability, weighted 40/35/25.
- **Per-note feedback grades (real-time, multi-dimensional, 2026-07-22)**: a
  correct note used to give one flat center burst + a 2-tier chip ("Perfect!" /
  "Nice!"). Now the two graded dimensions the result card reports (timing +
  note-length) are shown LIVE, per note, so the kid sees _how_ they did — the
  reaction that makes practice feel rewarding. Pure selectors in `@piano/core`:
  `resolveTimingGrade(dtSignedMs, perfectMs, greatMs?)` →
  `perfect | great | early | late` (direction-aware), and
  `resolveLengthGrade(heldMs, expectedMs, tolMs, goodFrac?)` →
  `good | short | long`. The web mapping lives in
  [`practice-scoring.ts`](../../packages/web/src/practice/practice-scoring.ts):
  - **Press (timing)** → a grade-coloured chip (gold=perfect, green=great,
    blue=early/late) and a **grade-scaled celebration AT the pressed key**:
    burst and soft ring in the **note's own colour** (synesthesia/theme via
    `noteColor` — the same palette free play and the lane tiles use, 2026-07-22)
    plus a rising light **stream** (`spawnStream`) on clean (perfect/great) hits
    — free-play visual parity. The grade lives in the chip colour, the effect
    size (20→8 particles), and the tile bloom. Guided mode is always "perfect".
  - **Release (length)** → its own colour channel so it doesn't fight the timing
    chip: a **good hold** shows a cyan pulse at the key (no text); a **short /
    long** hold shows a gentle low nudge chip (`lengthShort` / `lengthLong`) +
    amber pulse. Two-sided (good is celebrated), gentle framing (banned-list: no
    shame).
  - **Unified chip placement (2026-07-22)**: every per-note verdict chip —
    timing, wrong-note "you played X", the tick's auto-Miss, and the length
    nudge — rides the pressed/missed note's key x (clamped on-screen,
    `CHIP_EDGE_PX`), in two bands: `CHIP_Y_FRAC` (0.6) for press verdicts,
    `LENGTH_CHIP_Y_FRAC` (0.82) for release nudges. They used to be scattered
    (timing/miss centered, length at the key).
  - **Tile hit bloom** (`render/lane.ts` `drawHitBloom`): at the moment of a
    correct press the falling tile itself blooms — two soft, phase-offset light
    rings expanding outward (a water-ripple 爽快感) + a quick bright core flash,
    additive-blended so they read as light not paint, decaying over ~380 ms.
    Driven by `LaneNoteView.hitFxMs` (wall-clock, stamped by scoring on hit) so
    it animates smoothly even when the guided clock freezes; absent/stale → no
    bloom. Replaces the old "tile just turns green" so the hit MOMENT on the
    note feels satisfying.
  - Kept deliberately soft (modest particle counts, gentle colours) so richer ≠
    noisier — the app's relaxing feel is preserved. `spawnRipple` is pool-capped
    (≤24) so fast passages can't saturate.
- **Judgement system coherence pass（2026-07-25）**: an audit of "what the
  player sees per note" vs "what the result reports" found the two were
  unrelated systems. Four root fixes:
  - **One judgement vocabulary, untranslated.** The verdict words were
    half-localized — a JP player saw `Perfect!` / `Great!` (loanwords with no
    `jp` entry) mixed with 「⏱ ちょっと早いよ」「弾いた音: C4」 in the same
    passage. All momentary verdicts are now short English caps in every locale:
    **PERFECT / GREAT / GOOD / MISS**, `✗ C4` for a wrong key, and `HOLD LONGER`
    / `HOLD SHORTER` on release. This is the genre convention (beatmania / DDR /
    SDVX / CHUNITHM label judgements in English caps over a Japanese UI — a
    verdict must be readable in peripheral vision in <200 ms). These are TIERS
    ONLY: no per-note direction wording (see the judgement section for why).
    Everything that isn't a momentary verdict (settings, result prose, lane hand
    labels) stays fully localized.
  - **Timing judgement rebuilt on `JudgeProfile` / `judgeTiming`** — see the
    dedicated section under Architecture. Four defects fixed at the root: the
    tier and the credit were computed separately and contradicted each other,
    the `EARLY` tier was mathematically unreachable, the tap window was
    asymmetric (1 : 2.9), and the boundaries were not frame-aligned.
  - **`JudgeTally` — one source of truth** (`@piano/core` `createJudgeTally` /
    `resetJudgeTally` / `record{Timing,Length,Miss}Judgement` /
    `summarizeJudgements`). Lives on `practice.judge`, reset **in place** at
    section start (no hidden-class churn on the hot path). Written by the same
    `judgeTiming` call that picks the chip (practice-scoring) and by the
    auto-miss (practice-tick); read by the lane HUD and the result card. The
    continuous score sums still feed the STAR maths — this tally feeds
    everything the player is SHOWN, so live and result cannot disagree.
    `summarizeJudgements` derives accPct / cleanPct / mean signed + absolute
    deviation / standard deviation + unstable rate / lean direction, and refuses
    to claim a lean below `JUDGE_TENDENCY_MIN_SAMPLES` (4) or inside
    `JUDGE_TENDENCY_MIN_MS` (25).
  - **Per-channel chip throttle.** `showHitChip` was throttled to one chip per
    100 ms **globally**, so a release nudge (lower band) swallowed the next
    note's timing verdict (upper band) at eighth-note speed — the feedback
    looked arbitrary. The throttle is now per `channel` (`PRESS_CHIP_CHANNEL` /
    `RELEASE_CHIP_CHANNEL`); the two bands never overprint, so they have no
    reason to share a budget. Callers that pass no channel share the default
    bucket (free-play hits, MIDI-connected toasts).
- **Rhythm-game standard pass（音ゲー業界標準化, 2026-07-23）**: an audit vs
  genre conventions (Synthesia / Melodics / Rocksmith) closed eight gaps:
  - **Lane beat grid**: `buildLaneBeatGrid` (section-notes.ts) emits
    measure/beat lines from the measureGrid (same countIn anchor + tempo scale
    as the notes, GO downbeat included, closing barline at section end); songs
    without a grid get a uniform beatMs/beatsPerMeasure fallback
    (shell-practice.ts). Drawn by `lane.ts` (accent 0.13 / beat 0.05 alpha, beat
    lines skipped under 18 px spacing).
  - **Resume runway**: `practice-visibility.ts thaw()` rewinds ≈2 beats
    (`getResumeRewindMs`, clamp [900, 2500] ms) on pause/background resume for
    rhythm/listen — Transport `.seconds` seeks back in lockstep and the
    forward-only amortized cursors (laneDrawFromIdx / \_cursorScanIdx) reset so
    the rewound span redraws; unresolved notes get a second chance. Guided is
    exempt (its clock waits).
  - **Quick restart**: ↻ `#ptbRestart` in the practice top bar — one-tap
    same-section retry (was ✕ → song panel → ▶, 3 taps).
  - **Note speed (hi-speed)**: `prefs.noteSpeed` slow/normal/fast (1.45 / 1 /
    0.7 × lookahead ONLY — judgement windows, count-in, and audio are
    untouched). Settings-panel segment, persisted, live-applied mid-run via
    `recomputePracticeTimings`.
  - **Mash resistance**: a rhythm-mode MIDI wrong-press breaks `sectionCombo`
    and increments `practice.extraPresses`; the result card shows a
    "よけいな音 n" fact row (`#resExtraRow`, hidden at 0). No score deduction
    (accuracy stays hits/target — banned-list gentle), but sweeping every key no
    longer clears with a full combo. Mic onsets exempt (misdetection).
  - **Practice-option memory**: per-song `lastSettings` (P2-20) now also carries
    `ghostOn` / `metronomeOn`.
  - **Live HUD**: thin section-progress gauge on the top-bar pill
    (`#ptbProgressFill`, 10 Hz) + a live combo in the lane from 5 (rhythm only;
    fades silently on break — no shame).
  - **Loop lead-in**: loop laps start at count-in minus 2 clicks
    (`startPracticeSection(idx, {lapLead:true})` → Transport offset start) —
    timeline/judgement identical, just less waiting per lap.
- **Three visible judgement bands + the hit-error bar**: the lane paints PERFECT
  (bright core), GREAT (soft green) and GOOD (pink) from the active
  `JudgeProfile` — symmetric, so all three tiers are readable before the note
  lands — and an osu!-style hit-error bar under the hit line showing where the
  recent presses actually landed. Previously only PERFECT + one asymmetric
  window were drawn, and there was no direction feedback at all beyond a tier
  label that could not fire.
- **Live judgement HUD（2026-07-25, rhythm only）**: the lane used to show a
  lone small `×N` at the right edge, which says nothing about accuracy, nothing
  about how clean the hits were, and vanishes the moment it breaks — mid-run the
  player had no way to read their own state. `render/lane.ts` now draws the
  genre-standard pair:
  - **Combo centred above the hit line** (number + `COMBO` caption, grows 30→40
    px with the streak, capped). Centre because that is where the eyes already
    are; the right-edge chip was outside the reading path.
  - **Judgement panel, top-right of the lane**: running accuracy % (`--` until
    the first verdict, so a run never opens at a discouraging 0%) over the
    per-tier counts, dimmed at 0 so the full scale stays legible. Fed
    `practice.judge` directly — the same object every frame, accuracy derived
    with integer math, so the panel costs **zero per-frame allocation**. Labels
    and colours come from `TIMING_TIER_STYLE` in `@piano/core` — the ONE
    judgement vocabulary, read by the live chips, the lane panel and the result
    breakdown alike, and not plumbed through `t()` (there is nothing to
    localize). Guided/listen pass `null` (guided grades every press `perfect` by
    design, so a breakdown there would claim a timing quality that was never
    measured).
- **Encouragement system**: replaces numeric combo display with escalating
  bilingual messages (`Nice! → Great! → ... → Awesome!`), each triggering a
  unique visual effect.
- **Result: per-note judgement breakdown（2026-07-25）**: the result card
  reported only rolled-up percentages, so a run that produced 40 individual
  verdicts ended as "Timing 78%" — no breakdown, no direction, and no link back
  to what the player had just been shown note by note. `result-card.renderJudge`
  (`#resJudge`) now paints the analysis from the snapshot's `JudgeTally`:
  - a **proportional stacked bar** (shape of the run before any number is read),
  - **per-tier counts** in the same words the chips used
    (`PERFECT n GREAT n EARLY n LATE n MISS n`, zeros dimmed not dropped),
  - **`judgeSpreadFmt`** — mean ABSOLUTE deviation ("how tight",
    direction-free),
  - **`judgeTendency{Late,Early}Fmt` / `judgeTendencyEven`** — which way the
    playing leaned + the one adjustment it implies. This is the genre-standard
    deviation read-out (beatmania FAST/SLOW counts, osu! mean error). `even` is
    a genuine compliment with its own positive line, not a fallback, and below
    the sample floor the card says **nothing** rather than guessing.
  - the same treatment for holds (`GOOD / SHORT / LONG` +
    `judgeHold{Short,Long}`), shown only when releases were actually scored
    (mic-only practice has no note-off).
  - The count labels stay untranslated (they must match the chips); the prose is
    localized (it is coaching, not a verdict). Rhythm only. The snapshot holds a
    **copy** of the tally — the next section start zeroes the live one in place,
    which would otherwise blank the block behind a langchange re-render.
- **Section-result coaching (Knowledge of Performance)**: after a scored
  (rhythm-mode) section, the result card pairs one genuine _strength_ with one
  specific _next step_, derived from the already-computed accuracy / timing /
  note-length percentages, and tints the matching stat row.
  `PianoCore.pickSectionFocus(accPct, timingPct, durPct, stars)` is the pure
  selector (`packages/core/src/state/practice-state.ts`); `result-card.ts`
  renders it into `#resFocus`. Research basis: KP > KR for multi-dimensional
  motor tasks (systematic review, 2021); pair strength + specific strategy (EEF
  2019; Mueller & Dweck 1998 process-praise). **Faded feedback** — a clean ★3
  run returns `null` (celebrate, don't coach), per the guidance hypothesis
  (Salmoni 1984). A dimension is named as a strength only above
  `SECTION_FOCUS_STRENGTH_FLOOR` (55); below that the praise is effort-based so
  it stays calibrated to reality. The free-play HUD coaching
  (`quality.ts buildCoachingFeedback`) is the live-play sibling; this is its
  end-of-section counterpart.
- **Self-assessment (self-regulated-learning reflection)**: the result card ends
  with an optional, **non-persisted** "How did that feel?" tap (😣 / 🙂 / 😄).
  The reply is calibration-aware but never contradicts the child's own feeling
  and never shames a low score — the "earned-confidence" replies fire only on a
  scored run that actually cleared (★2+); every other path uses a reply that
  makes no score claim. The choice lives only in a `result-card.ts` closure
  (`selfAssessChoice`), resets per attempt, and is **never stored**
  (kid-initiated reflection, not surveillance — banned-list). Research: the act
  of self-rating itself raises both motivation and performance in children's
  piano practice (Int J Soc Robotics 2023) and is the self-evaluation phase of
  Zimmerman / McPherson self-regulated learning. DOM: `#resSelfAssess` (prompt +
  `#resFeelTricky` / `#resFeelOk` / `#resFeelGreat` + `#resFeelResult`);
  listeners attach once at factory creation.
- **Growth chart (trajectory)**: `result-card.ts drawHistoryChart` plots the
  last 8 attempts as two trend lines — **accuracy (gold, primary, 3-star
  halos)** and **timing (cyan)** — over a shared 0–100% axis, with a legend. The
  caption is **self-referenced and growth-framed**: new personal best → "🌟 Best
  yet!", else gain-vs-first-attempt → "↑ +X%", else "Keep going". The old red "↓
  -X%" loss-frame was removed — there is no "you went down" branch by design
  (banned-list: no shame/loss copy, SDT competence).
- **Pre-flight scaffold (feed-forward)**: the song panel shows a gentle "Tricky
  last time? Tap 🎧 Listen first" nudge **above the Start button** when the
  selected section's recent attempts ended in a run of misses — scaffolding
  _before_ the next try, not only after failing again (Hattie & Timperley 2007
  "where to next?"). `PianoCore.needsPreflightScaffold(historyStars)` (pure;
  trailing 0-star run ≥ 2, same threshold as the result-card escalation) drives
  it; `song-panel-render.ts` renders `#songPreflightHint`. Hidden in Listen mode
  (already listening) and clears the moment a star is earned. Kid-initiated, no
  shame copy. The nudge is **adaptive**:
  `PianoCore.planSectionScaffold(history)` escalates with struggle depth — a
  shallow run (2) gets the low-friction "Listen first"; a deeper run (≥3)
  escalates to the strategy matched to the latest attempt's bottleneck —
  **one-hand** when notes are still missed (accuracy < 70), **slower tempo**
  when notes land but timing lags (the render falls back to one-hand when
  already at the slowest tempo). Mirrors Wood/Bruner/Ross 1976 (more support the
  more the learner struggles). A one-tap `#songPreflightApply` button
  **applies** the suggestion (sets mode / hand filter / tempo, then re-renders)
  — all three mutations are side-effect-free, matching the manual rows; autonomy
  is kept (the kid can still change it by hand).
