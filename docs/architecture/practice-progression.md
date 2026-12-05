# Practice progression

> Background and history for a rule summarised in
> [`CLAUDE.md`](../../CLAUDE.md). The rules there are binding; this file
> explains why they exist and how they were found. Moved here verbatim on
> 2026-12-05.

## Practice progression: the ladder, the order, the stamps (2026-07-27)

An audit of "does the app actually make practice efficient" found the gating was
in the wrong place in three different ways. All three are now fixed at the
mechanism level, and the direction of travel is **fewer locks, better
signposts** — locks buy compliance while the app is novel, and this app's whole
design bets on intrinsic motivation instead.

**1. The tempo ladder is PER SECTION.** It used to be per song
(`SongProgress.unlockedTempos`), so it could be climbed entirely on the easiest
passage and then full speed opened for the hardest one. Real save data from the
device: Für Elise with A1 at ★3, B and A2 at ★1, and every tier from 50 to 100
unlocked — the gate existed but never stood between the player and the passage
that needed it. It now lives on `SectionProgress.unlockedTempos`, because a
section is the unit that is actually being learned.

- **Migration is seeding, not resetting.** `getSongProgress` copies an old
  song-level map into EVERY section (including ones the save never mentioned)
  and then deletes the legacy field. Nobody loses a speed they earned; verified
  on the device's real save in a headless run of the built bundle.
- **A song's speed is the SLOWEST section's ceiling** (`highestTempoAllSections`
  — the MIN, not the max). The mastery ring, the journal's tempo pips and the
  platinum seal read it, so "you play this at full speed" cannot be minted on
  the easy opening.
- One reader for the map: `sectionTempoUnlocks(section)` defaults it, so a save
  predating the change cannot produce an `undefined[tier]` at a call site.

**2. The ladder goes both ways.** `planTempoStepDown` offers the tier below on a
★1 clear, and the result card has ONE button that points whichever way the run
earned (`#resTempoShift`) — the two plans are mutually exclusive by star count,
so one element with one handler cannot contradict itself the way two buttons
could. ★0 stays with the scaffold (`planSectionScaffold`, which can also change
hand/mode and escalates with struggle depth); the shift button yields when that
is already proposing a tempo change. Why a one-way ladder is wrong: above some
tempo the hands stop correcting mid-gesture and run pre-planned ones, so a
passage owned slowly is only partly owned fast — and repeating one thing under
one condition is maximally blocked practice, best in-session and worst for
retention (Shea & Morgan 1979 and the music replications since).

**3. Sections are not locked at all.** They used to unlock in order at ★1, which
spent the player's freshest attention on the easiest passage and kept them out
of the one that needed work — the opposite of how a piece is taught.
`unlockedSections` is gone (stripped from the blob on load), and so is
`computeUnlocks`'s `unlockedSecKey`. In its place `pickPracticeTarget` (pure)
returns one recommendation — **unplayed → weakest → whole song**, ties toward
the earlier section so the chip does not jitter — rendered as a chip on one row
plus a one-line reason under the list (`#songTargetHint`). Rocksmith is the
precedent: every phrase is playable from the start and the game tells you which
one is holding you back. Framing never names a weakness out loud.

**4. Three stamps for the RETURN.** The set rewarded days-in-a-row and
volume-per-day but nothing for coming back to the same passage after a break —
which is the most productive thing a learner can do with a hard one, since
finger-sequence skill improves measurably during sleep with no practice at all
(Walker et al. 2002/2003). Added: 🌙 `overnight_gain` (new best on a part first
met on an earlier day), 📆 `spaced_3_days` (one song across three different days
— days, not consecutive days, so a gap cannot reset it), 🪜 `tempo_climb_3` (one
part cleared at three different speeds — rewards USING the ladder, where
`tempo_100_unlocked` only ever rewarded arriving at the top). Deliberately NOT
added: more volume stamps. There are already two repetition ones, and more would
make "sitting still for longer" the reward.

- **Full-song challenge（1曲チャレンジ, 2026-07-21）**: the practice path's
  visible endpoint — "eventually you play the whole song". The song panel's
  section list ends with a gold **👑 challenge row** (guided/rhythm modes;
  listen keeps its existing "Play full song" toggle). Locked with a
  deterministic, chaseable goal ("★1 on every part — {n} to go"); once every
  real section has ★1 it unlocks, and selecting it makes
  `practice. fullSongMode` target the whole song: **rhythm = the scored run**
  (tempo ladder applies — a slow full run still counts; `buildFullSongNotes`
  scales by tempo + applies mic chord-relaxation), guided = an untimed
  play-through. A ★1+ scored run shows the **"🏆 Song clear!"** card (milestone
  framing, big celebration, no Next button), awards the one-time
  `first_full_song_clear` stamp, and can unlock the next tempo tier (★2+, same
  gate as sections). Stars/bestPct/history persist under the reserved
  pseudo-section `FULL_SONG_SECTION_ID = '__full'`
  (`PianoCore.computeFullSongChallenge` is the pure state selector). Seals and
  whole-song stamps walk real section IDs and stay unaffected, but the
  challenge's stars DO count toward star totals (2026-07-22):
  `computeSongMastery` adds `fullSongStars` into `starsEarned` and sizes
  `starsPossible = (sections + 1) × 3`, so the ring %, journal Stars row, and
  title-strip ⭐ move when the run is cleared (they used to ignore it). The
  journal shows a 👑 on cleared songs + a 👑★n dot in the section-dots row. Loop
  practice is disabled for the run (the clear card must appear), and a 0★ run
  keeps the gentle tier0 copy + scaffold retry (the "listen first" support keeps
  the full-song target → full-song listen). Banned-list notes: unlock predicate
  is deterministic and always visible; the clear is attempt/milestone-based (★1,
  not perfection); no time pressure.
- **Onboarding + endgame completeness pass（2026-07-21）**: closed the "strong
  middle, weak start, no ending" gap from a game-design review.
  - **First-run welcome** (`first-run-welcome.ts`, `#firstRunWelcome`): a
    dismissible card on the title screen shown only on a cold start (no
    progress, no pianist name, not dismissed → `prefs.welcomeDismissed`).
    Greets, one-line explainer, a primary CTA to the recommended first song
    (`fur_elise` else first registered), and a "set my name" nudge into the
    pianist editor. NOT a blocking tutorial (banned-list). A "👈 Start here"
    chip (`startHereChip`) marks the recommended song button while the welcome
    shows. Refreshed via `refreshFirstRun()` inside `_ui.refreshJournal()` +
    `returnToTitle` + pianist `onSaved` (so it retires the moment there's
    progress/a name), and re-localized on `langchange` (built from JS, not
    `data-i18n`).
  - **Mode explainer** (`#modeHint`, `song-panel-render.ts`): a one-line,
    mode-conditional description under the mode row (`modeListenDesc` /
    `modeGuidedDesc` / `modeRhythmDesc`) — teaches Listen/Guided/Rhythm where
    the choice is made, no separate tutorial.
  - **Library capstone / endgame** (`PianoCore.computeLibraryCompletion`, pure):
    the journal rollup now shows a **medals row** (🥇 gold / 💎 platinum counts
    — previously computed but never rendered) and a **capstone row** for the
    highest library-wide milestone reached (`allTouched` → `allFullCleared` →
    `allSilver` → `allGold` → `allPlatinum` → **`libraryMastered`**,
    positive-only, `capstone*` keys); the same capstone chip rides the
    title-screen library strip. **`libraryMastered` is the TRUE 100%
    (2026-07-24, J1)**: every song platinum-sealed AND every full-song challenge
    three-starred, so it lines up exactly with the mastery ring hitting 100%.
    Before it, `allPlatinum` (section-only) was the top milestone yet the ring
    could still read <100% because full-song ★3 wasn't required — the final goal
    had no name. `LibraryCompletion.fullMastered` counts the ★3 full runs. Two
    long-tail stamps keep goals alive after one song is maxed: `first_platinum`
    💎 (a song to all-3★ + 100% tempo) and `full_song_master` 🎼 (3 distinct
    songs full-song-cleared). The result-card stretch button no longer dead-ends
    at 100% — when `pickNearCompletion` is empty but songs are touched,
    `pickStretchSong` returns `ADD_SONG_SENTINEL` ('\_\_addsong') and the button
    becomes "➕ add more free songs" (`stretchAddSong`), routing to the add-song
    modal (`openAddSong`).
  - **Milestone audio** (`practice-tone-audio.playSongClear`): a full-song ★1+
    clear plays a short piano fanfare (C5→E5→G5→C6) on the **result screen
    only** — respecting `sound-design-minimal-se` (no live-play SE, no gamey
    bloops; just extends the existing result-screen `playStampCelebration`
    pattern to the practice path's summit, which fills the MIDI/headphone
    silence there).
  - **Difficulty band on the library pick-list** (`libraryLevelToDifficulty`):
    each "Add a song" row shows the 🌱/🌿/🌳/🏔️ band derived from the catalog
    `level` (1→sprout … 4→mountain), so the level-1–4 and plant systems agree at
    the point of choosing.
  - **Quest rewards localized** (`qstReward1..11` via `QuestDef.rewardKey`) —
    the free-play quest taglines were hardcoded English.
  - **Deliberately deferred**: persisting free-play progress (best stage /
    session records). Free-play is a sandbox by design; turning its
    session-ephemeral flow into a saved chase risks making free exploration feel
    graded (brushes the banned-list "keep it intrinsic / no false-progress"
    values), so it wants its own careful design pass, not a bolt-on.
- **Weekly growth rollup (journal)**:
  `PianoCore.weeklyLibraryGrowth(sections, weekStartMs)` (pure) averages each
  section's accuracy/timing gain (latest − first) across the current ISO week
  and reports the larger **positive** axis; the journal's `renderLibraryRollup`
  shows a "📈 This week: Accuracy/Timing +Xpt" row **only when the kid
  improved** (axis null → no row). Positive-only by design — no "you went down"
  line (banned-list; SDT competence). Lifts the per-section growth framing to
  the whole library. (Both the aggregation and the journal render are
  unit-tested — `journal-modal.test.ts` drives the real `render()` through
  `@piano/core` and asserts the growth row + its positive-only suppression.)
- **Journal "show-what-you-store" pass (2026-07-24, J2–J6)**: an audit found
  several rhythm-game-standard metrics were being computed/stored then never
  surfaced. Fixed:
  - **Per-song self-best** (`SongMastery.bestPct` / `bestCombo`): the journal
    repertoire book now shows a `🎯 N%  🔥 ×M` best line (touched songs only —
    an untouched 0%/×0 reads as a scold). `bestCombo` is now persisted per
    section (`SectionProgress.bestCombo`, non-decreasing, written in
    `result-card.completePracticeSection`) — previously `sectionBestCombo` fed
    only stamp predicates then evaporated. `computeSongMastery` takes the max
    across all sections + the `__full` run.
  - **Calendar day detail** (J5): a practiced calendar cell is tappable and
    fills a detail panel with that day's songs · sections · best-★ · ×attempts
    (seeded to the most-recent practiced day). The `sectionsByDay` data was
    already collected but only drove the on/off dot.
  - **Practice-session recap** (J4, `#practiceRecap`): a gentle "🎉 Nice
    practice!" card on return-to-title after a scored session — cleared count,
    stars this session, today's minutes. Session-scoped (a `Map` in shell-ui),
    never persisted, no goals/shortfall. Fires on EVERY return-to-title path via
    the new `PracticeFlow` dep `onReturnedToTitle` (🏠 / ✕ quit / song-panel
    Back / result Home all funnel through `returnToTitle`).
  - **"▶ Continue"** (J6, `#titleContinue`): a one-tap resume into
    `progress.lastSongId` (written at section start, listen excluded) on the
    title screen — the standard "continue where you left off" the title screen
    lacked.
