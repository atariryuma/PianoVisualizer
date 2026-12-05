# Timing judgement

> Background and history for a rule summarised in
> [`CLAUDE.md`](../../CLAUDE.md). The rules there are binding; this file
> explains why they exist and how they were found. Moved here verbatim on
> 2026-12-05.

## Timing judgement (2026-07-25) — `JudgeProfile` + `judgeTiming`

All of it lives in
[`practice-state.ts`](../../packages/core/src/state/practice-state.ts), modelled
on what the genre actually does (beatmania IIDX, CHUNITHM, maimai, ONGEKI, DDR,
osu!). Five rules — the first four were each a bug before:

**1. Tiers carry QUALITY only: PERFECT / GREAT / GOOD, then MISS.** Direction is
NOT a tier. It used to be (`perfect | great | early | late`), which is both
non-standard and structurally fragile: a directional tier lives in the gap
between the GREAT edge and the window edge, so a band change can squeeze it to
zero width. That had shipped — the GREAT band was `perfectMs * 2` = 180 ms
against a 120 ms early window, so **`EARLY` was mathematically unreachable**:
the app could report LATE but never EARLY, and the grade tally showed a
structural zero no matter how the player leaned.

**2. One call produces the tier AND the credit.**
`judgeTiming(dtSignedMs, profile)` → `{ grade, score, inWindow }`. Never compute
one without the other. They used to be separate — an absolute threshold for the
chip, `1 - |dt| / window` over _asymmetric_ windows for the score — so the same
offset gave the same chip and wildly different credit:

|         dt | old chip    | old credit | new chip | new credit |
| ---------: | ----------- | ---------: | -------- | ---------: |
| **−90 ms** | **PERFECT** |   **25 %** | PERFECT  |      100 % |
|     +90 ms | PERFECT     |       74 % | PERFECT  |      100 % |
|    +220 ms | GREAT       |       37 % | MISS     |          — |

An early-leaning learner therefore saw nothing but PERFECT chips while the
timing percentage stayed too low to clear ★3, with no explanation anywhere.
Credit is now `TIER_SCORE[grade]` (PERFECT 1 / GREAT 0.7 / GOOD 0.3) — a
weighted sum of tier counts, which is how the genre computes accuracy (osu! 300
/ 100 / 50 = 1 : 1/3 : 1/6; IIDX EX score 2 : 1 : 0). With credit defined _by_
the tier, that class of bug cannot exist.

**3. Windows are SYMMETRIC.** Every published tap-note window in the genre is
mirrored (IIDX ±16.67/±33.33/±116.67/±250; CHUNITHM ±16.66/±33.33/±66.67/±83.33;
maimai ±16.67/±50/±100/±150; osu!mania 16 / 64−3·OD / 97−3·OD / …). Asymmetry
appears only on HOLD ticks, a different mechanic. The old −120/+350 tap window
(1 : 2.9) let a learner run most of a beat behind at full credit, which made the
auto-miss nearly unreachable and the drag coaching dishonest.

**4. Boundaries are whole 60 fps frames** (`JUDGE_FRAME_MS`, asserted in tests).
A genre convention — the published windows above are all multiples of 16.67 ms —
and here more than convention: the rAF loop, the lane, and the mic onset
detector are all frame-quantized, so sub-frame boundaries claim resolution the
pipeline does not have.

**5. Windows are per INPUT PATH × player-chosen strictness.**

| profile |     PERFECT |        GREAT | GOOD (= hit window) |
| ------- | ----------: | -----------: | ------------------: |
| MIDI    |  4F ≈ 67 ms |  8F ≈ 133 ms |        12F = 200 ms |
| mic     | 6F = 100 ms | 10F ≈ 167 ms |        15F = 250 ms |

`resolveJudgeProfile(isExactInput, strictness)`; `JUDGE_STRICTNESS_SCALE`
multiplies every boundary (easy 1.3 / normal 1 / **strict 0.7**, which brings
MIDI to ≈ osu! OD5).

No published game varies windows by input DEVICE — the genre treats them as a
chart/difficulty property and handles device variance with calibration. We split
anyway because the mic path carries ~±30-40 ms of irreducible jitter (onset FFT
2048/48 kHz ≈ 43 ms + frame quantization, and `MIC_INPUT_LATENCY_MS` compensates
a _variable_ lag with a constant), so judging it on a ±50 ms window would be
measuring our own noise. **The split is the automatic FLOOR; the player-facing
knob is the strictness setting** (`prefs.judgeStrictness`, a settings segment) —
that is how the genre expresses strictness (osu!'s Overall Difficulty,
StepMania's TimingWindowScale) and it is what stops the windows from changing
silently when a keyboard is plugged in. The card reports both (`judgeCondFmt` →
"判定: ふつう ・ 入力: MIDI"), because two attempts judged differently are not
comparable.

Everything downstream must follow the **active** profile, never a captured
constant — the input path and the setting can both change mid-section:

- `practice-scoring` picks the profile per press from `isExact`.
- `practice-tick.getJudgeProfile()` reads the active `goodMs` per tick, so the
  auto-miss deadline matches what the scoring would still accept. Scoring, tick
  and lane all take the SAME dep shape — one answer to "which windows are in
  force". The shell memoizes the resolution on the strictness (three per-frame
  readers × a fresh object per non-1× scale was ~180 short-lived objects/s).
- `practice-lane.getJudgeProfile()` feeds the DRAWN bands. The visible hit zone
  is the game's promise about when a press counts; if it doesn't track the
  profile, the lane shows one contract and the scoring applies another.

**Direction is reported as a DISTRIBUTION, never as a per-note indicator.** Two
reasons. It teaches more — bias (where the cloud sits), consistency (how wide it
is) and the standard it's judged against are all readable at once, which no
label carries. And Konami holds a patent on fast/slow indicators, which DJMAX
removed its own implementation over, so a discrete early/late readout is a form
worth staying away from in a shipping app. Concretely:

- **Live**: `JudgeErrorRing` (fixed-size, hot-path-safe, ticks fade by recency
  index so no timestamps are needed) → the lane's hit-error bar under the hit
  line, osu!'s hit-error bar.
- **Result**: `drawErrorDistribution` — the run's own tier bands with the mean
  offset and a ±1σ span marked — plus the standard deviation (osu!'s unstable
  rate is this × 10; accumulated from `dtSqSumMs` so the whole summary stays
  O(1) in memory). The chart shares `drawJudgeScale` with the live hit-error
  bar: same scale, two sizes, one drawer. It is painted ONLY while the
  disclosure is open — the canvas measures 0 wide inside a `hidden` container.
- **Prose coaching** derived from the aggregate mean is fine and stays.

**Star thresholds moved with the credit model** (`STAR_TIERS` timing 60→85 for
★3, 30→55 for ★2). Under the old flat curve a learner dragging ~120 ms scored 63
% and cleared a 60 % gate, so ★3 said nothing about timing. Simulated over
normal-distributed players on both profiles: steady 99-100 %, average 87-94 %,
dragging 66-73 %, unsteady 73-78 % — so 85 admits the first two and holds back
the last two on either path, while 55 still admits anyone who played the section
through. Stored stars are non-decreasing, so no existing progress is lost.

**Tightening PERFECT made calibration matter, so the result separates the two
causes.** `JudgeSummary.looksLikeSetupIssue` is set when the lean is large
(`JUDGE_SETUP_SUSPECT_MS` 60) **and** nearly every press missed the same way
(`|mean| / meanAbs ≥ JUDGE_SETUP_CONSISTENCY` 0.8). That signature is a setting,
not a habit, and the card then points at **note speed first, then the audio
offset** — beatmania's own documented procedure (adjust scroll speed before
offset when the early/late balance is skewed). Coaching "press a little sooner"
there would be teaching the child to compensate for our configuration.
