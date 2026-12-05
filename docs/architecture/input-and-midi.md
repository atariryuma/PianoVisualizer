# Input: MIDI, microphone, startup

> Background and history for a rule summarised in
> [`CLAUDE.md`](../../CLAUDE.md). The rules there are binding; this file
> explains why they exist and how they were found. Moved here verbatim on
> 2026-12-05.

## MIDI input by platform

The app prefers Web MIDI input (polyphonic, velocity-aware) and falls back to
mic detection. Support is **not uniform across platforms**:

- **Desktop Chrome / Edge / Steam Deck browser**: Full Web MIDI API + USB MIDI +
  (on Chrome) BLE-MIDI. Best experience.
- **Android Chrome**: Web MIDI API works for **USB MIDI only**. BLE-MIDI devices
  are not enumerated (long-standing Chromium limitation). Users must connect via
  USB-C OTG or fall back to mic.
- **iPad / iPhone (any browser)**: **Web MIDI API is not implemented in WebKit**
  (Bug 107250, no roadmap). All iOS browsers use WebKit, so Chrome/Firefox/Edge
  on iPad are equally blocked. The app detects this via `isAppleMobile()` and
  surfaces a tooltip pointing users to the
  [Web MIDI Browser](https://apps.apple.com/us/app/web-midi-browser/id953846217)
  iOS app (a third-party browser that polyfills Web MIDI + BLE-MIDI). Without
  that app, iPad users are mic-only.
- **Native iOS/Android app (Phase 2+)**: Full MIDI via the
  [`capacitor-piano-midi`](../../packages/plugins/capacitor-piano-midi/) plugin
  — CoreMIDI on iOS, `android.media.midi` on Android. USB + BLE both work
  natively.
- **Roland GO:PIANO88 / similar BLE-MIDI keyboards**: Pairing via Roland Piano
  App / GarageBand works for native iOS apps but does **not** make the keyboard
  available to Safari. Don't pair via iOS Settings → Bluetooth either; Roland's
  docs say to pair through the music app.

## Input source: MIDI ↔ mic switching (2026-07-26)

**One flag was answering two different questions, and that is why there was no
switch.** `midiInput.enabled` means "a MIDI port is bound to the dispatcher" — a
hardware fact — but ~10 downstream sites read it as "MIDI is the input that
drives scoring and visuals", which is a routing decision. Because they were the
same boolean, the player's intent had nowhere to live: `attach()` set
`enabled = true` and called `suspendMic()` unconditionally, so plugging a
keyboard in silently ended acoustic play and **the only way back was to
physically unplug** (`detach()` → `resumeMic()`). Not an oversight — the model
had no room for a choice.

The two facts are now separate:

|                            | question                 | who answers                     |
| -------------------------- | ------------------------ | ------------------------------- |
| `midiInput.enabled`        | is a keyboard connected? | hardware (attach/detach, BLE)   |
| `ShellMidi.isMidiActive()` | are we listening to it?  | `prefs.inputSource` × `enabled` |

`resolveInputSource(pref, midiAttached)` in
[`input-source.ts`](../../packages/core/src/state/input-source.ts) is the pure
resolver; `describeInputSource` classifies the situation for UI. Rules:

- **`auto` is the default and follows the hardware** — a bound port wins
  (someone who connected a keyboard means to play it, and MIDI is strictly the
  better signal). This is the pre-existing behaviour, unchanged.
- **An explicit choice overrides the hardware in BOTH directions.** `mic` with a
  keyboard attached keeps the mic (the case that was previously
  unrepresentable); `midi` with nothing attached stays `midi`.
- **Pinned `midi` never silently falls back to the mic.** A fallback would flip
  the input mid-session while a keyboard boots / re-pairs / briefly drops — and
  since the judgement windows differ per input path (`JudgeProfile`), that means
  the _difficulty_ changing silently and the app scoring room noise. The UI says
  "waiting for a keyboard" instead (`InputSourceStatus.waiting`).
- **The choice persists** (`prefs.inputSource`, on the accept-list). An input
  selection that resets on reload is not a selection. Genre precedent: Synthesia
  lists every MIDI input with a per-device on/off; flowkey / Skoove / Simply
  Piano ask "keyboard or microphone?" at setup and let it be changed afterwards;
  Yousician exposes an Input setting; Rocksmith selects the device explicitly.
  All of them default to auto-detect and make the override explicit + sticky.

**Read the right one.** Hardware concerns (rescan policy, BLE takeover,
`verifyAlive`) keep reading `midiInput.enabled`. Everything that asks "which
device is the player playing" reads `isMidiActive()`: `mic-pipeline` (visual +
`activeNotes` gates), `practice-tick` (mic-onset scoring), `game-state-update`
(quality histories), `intro-hint-ui` (which hint + the mic meter),
`midi-dispatch` (whether a press reaches the scorer), `shell-practice` (the
judge profile, `micMode` chord relaxation, the result's `isExactInput`),
`mic-lifecycle` (whether boot acquires the mic at all), and
`latency-calibration` (which input the offset is measured on).

Consequences worth knowing:

- **The SELECTED SOURCE IS THE INPUT — no half-state.** With the mic pinned, a
  MIDI press is dropped at `midi-dispatch`: not scored, not reflected, no badge
  pulse, and `midi-indicator` stops naming the device. An earlier version kept
  the visual reflection on the reasoning that lighting the on-screen keyboard
  was "honest feedback that the device is alive"; device testing disproved it —
  reported as _"I switched to the mic but Bluetooth is still connected"_,
  because keys lighting up plus a "🎹 GO:PIANO88" badge is indistinguishable
  from the app still using the keyboard. Note-OFF is deliberately NOT gated, or
  a source switch mid-press would strand a lit key forever.
- **The port stays bound.** Switching back to 🎹 is instant and hot-plug /
  indicator / rescan logic keeps working; the app simply stops claiming it. The
  OS-level BLE link is not torn down.
- **`attach()` / `detach()` only move the mic when the resolved source agrees**,
  so connecting a keyboard no longer takes the mic from a mic-pinned player, and
  a dropped keyboard no longer hands a keyboard-pinned player the room mic.
- **A connected-but-ignored keyboard is stated out loud** (`inputMidiIdleFmt` →
  "🎙️ マイク入力 ・ GO:PIANO88 は使いません"). That is the one state a player is
  guaranteed to read as a bug unless the app says it.
- UI: the ⚙ → Input section's segment (`#inputSrcAuto` / `#inputSrcMidi` /
  `#inputSrcMic`) writes the pref; `ShellMidi.applyInputSourcePref()` resolves
  and moves the mic. The panel never touches the mic itself.
- **One predicate, one name.** "Did the player pin this source?" is
  `PianoCore.isPinnedTo(pref, source)`, and the modules that need it take the
  whole `getInputSourcePref` rather than a bespoke boolean — it briefly had
  three names (`isMicPinned`, `isMicExplicitlyChosen`, `isMidiPinned`), two of
  which were the same predicate.
- **`InputSourceStatus.waiting` is THE "is any input live" answer**, and
  `micUsable` folds in `micSuspended` as well as the two failure flags. The mic
  meter, the pill's ⏳ state and the intro hint all read it; they used to build
  three different conjunctions of the same raw flags and disagree.

## Startup: which input comes up, and when (2026-07-26)

`mic-lifecycle.decideInitialInputMode()` runs once, from `initAudio()` on ▶. Two
phases, and the ORDER is the whole design:

**Phase 1 — settle the MIDI question, but only when its answer matters.**
Probing before touching the mic is what keeps a keyboard user free of a
permission prompt, a privacy LED, and idle YIN/FFT. But it sits on the critical
path to the microphone, so:

- **`inputSource === 'mic'` → the probe is skipped entirely.** No MIDI answer
  can change the decision, so waiting for one is pure startup latency on exactly
  the path that player is waiting on.
- **Otherwise it runs, BOUNDED** by `MIDI_PROBE_TIMEOUT_MS` (1.2 s). Normally it
  resolves instantly — boot already fired `initWebMIDI()` and `midi-init` now
  shares that promise — so this only bounds a stalled CoreMIDI bridge, which
  previously meant no keyboard AND no mic with nothing on screen saying why.

**`initWebMIDI()` is idempotent by SHARING ITS PROMISE, not by returning
early.** Boot does `void initWebMIDI()`; the ▶ path does `await initWebMIDI()`.
With the old `if (_accessRequested) return`, that await resolved instantly while
the boot probe was still in flight, so the mic decision could be taken against
an unknown MIDI state: no port seen yet → acquire the mic (prompt + LED) → the
probe lands, finds a keyboard, and `attach()` suspends the mic again.

**The play screen does not wait for the microphone.** `initAudio()` resolves as
soon as the audio GRAPH is built and kicks `decideInitialInputMode()` WITHOUT
awaiting it. It used to await it, and because `installStartButton` does
`await initAudio(); showRunningUI();`, every free-play start sat on the title
screen for the length of a `getUserMedia` device open — **measured at ~430 ms on
the iPad**, and reported as "it takes a while to switch to the mic". Nothing on
screen needs the stream: the graph is complete, the render loop reads the
analyser (silence until the source lands), and the mic meter is switched on by
`acquire()` itself. With a keyboard attached the decision costs ~0 ms anyway,
since it never calls `getUserMedia`. Two consequences to keep in mind:

- **The in-flight window is part of the model.** `decideInitialInputMode` sets
  `micSuspended = true` for its whole duration, so `describeInputSource` reports
  `waiting` until a stream actually exists. Without that the app spent those
  ~430 ms claiming `active: 'mic', waiting: false` with nothing open — the meter
  and the pill believing it.
- **Nothing else may await the MIDI probe in front of ▶.** `initAudio`'s
  re-entry branch used to `await initWebMIDI()`; now that `midi-init` shares its
  boot promise that re-enumerates nothing, so it was pure unbounded delay. A
  keyboard attached since the last init arrives via the statechange listener and
  the rescan poller, which are the paths that actually re-enumerate.

[`boot-session.test.ts`](../../packages/web/tests/shell/boot-session.test.ts)
pins the transition gating at runtime (a held-open `initAudio` must not show the
play screen);
[`startup-contract.test.ts`](../../packages/web/tests/contracts/startup-contract.test.ts)
pins the two source-level halves that have no runtime seam.

**Phase 2 — the decision table.** `foreign` = an iOS WKWebView wrapper that
polyfills Web MIDI but is NOT ours (Web MIDI Browser); see below.

| `inputSource` | keyboard attached | environment         | outcome                                  |
| ------------- | ----------------- | ------------------- | ---------------------------------------- |
| `midi`        | any               | any                 | mic never acquired (`midi-detected`)     |
| `auto`        | yes               | any                 | mic never acquired (`midi-detected`)     |
| `auto`        | no                | foreign iOS wrapper | mic skipped (`ios-wmb-skipped`)          |
| `auto`        | no                | anything else       | mic acquired                             |
| `mic`         | any               | any                 | mic acquired — even in a foreign wrapper |

**"Foreign wrapper" must not match our own app.** The test used to be
`isAppleMobile() && navigator.requestMIDIAccess exists`, and on the Capacitor
build that function exists _because we install it_ — so our own native app,
which ships `NSMicrophoneUsageDescription` and a working mic, was classified as
a browser whose `getUserMedia` is broken. Consequence on device: MIDI declared
as the input, zero ports attached, mic never asked for — **an iPad with no input
at all, from which `auto` could never recover**.
`isNativeMidiPolyfillInstalled()` separates the two. The same misclassification
had produced three separate symptoms, all fixed together:

1. `mic-lifecycle` — the mic was never acquired (no input at all).
2. `midi-indicator` — the practice pill showed 🎹⏳ "waiting for MIDI" while the
   settings panel said 🎙️. It also read the RESCAN POLLER as a proxy for "no
   input yet"; that poller runs from boot whenever no port is attached,
   including a perfectly working mic session. It now reads
   `InputSourceStatus.waiting`.
3. `intro-diag` — free play opened with "🎹 MIDI待機中… tap ⚙ then 🔵" over a
   live microphone. Suppressed on our own build unless the player pinned `midi`,
   in which case nothing else IS listening and the nudge is correct.

**`resume({explicit})` — an explicit choice outranks a platform heuristic.**
`micIntentionallySkipped` means "we chose not to even ask here". A player
picking 🎙️ in settings is better evidence than that guess, so the explicit path
attempts the acquire anyway; failure surfaces honestly via
`micPermissionFailed` + the intro hint. A successful acquire clears the flag (it
means "never attempted", and we just succeeded) — leaving it set would silently
re-block the next resume and keep the background MIDI poller running.

**Diagnostics.**
`[INPUT] pref=… active=… attached=… waiting=… midiIdle=… micSuspended=… micSkipped=… micFailed=…`
is emitted on every input-state change (deduped) and once at boot, and
`[AUDIO] mic ready in Nms (midi-probe Nms, getUserMedia Nms)` times the startup
phases. Both are `console.log`, which Capacitor forwards to the device log — the
native build hard-disables `remoteLog`. They exist because "the pill says MIDI
but settings says mic" and "the mic takes a while" are questions about the
SCREEN and the CLOCK that three rounds of device logs could not answer.

## MIDI pipeline invariants (2026-05-12, connection pass 2026-07-23)

The MIDI cluster was reshaped on 2026-05-12 to keep the connection + reflection
flow platform-uniform and predictable; a 2026-07-23 "connection smoothness" pass
(M1-M4) brought the entry points up to industry standard. The contracts the
cluster now relies on:

- **Boot-time init (M1).** `initWebMIDI()` runs at the END of
  `shell-bootstrap.boot()` — NOT lazily on song select. Repeat visits with a
  granted permission connect silently on the title screen; the statechange
  listener + rescan poller exist from t=0, and native-iOS OS-sheet pairing done
  on the title screen is no longer dropped (`native-midi-polyfill` portChange
  needs a live access singleton). `reconnectKnownBle()` fires right after it.
- **Multi-port binding (M2).** `midi-ports.ts` keeps a `boundPorts` Set and
  binds the dispatcher to EVERY eligible input (the Chrome-sample "listen on all
  inputs" pattern) — dual-port keyboards (DAW+MIDI) and multi-device setups no
  longer lose the real keyboard to enumeration order. `midiInput.port` is the
  FIRST bound port (display anchor); detach of one port promotes the next and
  only empties → full teardown (mic resume + poller). `onstatechange` attaches
  even while `enabled` (attach dedupes); the connected chip fires only on the
  first port. Mirrored-event dupes die in midi-dispatch's 30 ms dedupe. BLE
  takeover unbinds the whole set via `unbindAll()`.
- **BLE auto-reconnect (M3).** Every GATT handshake is timeout-wrapped (15 s;
  `gatt.connect()` on a non-advertising device pends FOREVER by spec).
  `gattserverdisconnected` → teardown (mic back immediately) + backoff retries
  (~23 s) against the same device; `reconnectKnown()` uses
  `navigator.bluetooth.getDevices` (feature-detected) for chooser-less boot
  re-pairing. The settings 🔵 button keeps the panel OPEN during the attempt
  ("接続中…" in the input pill), auto-closes only on success.
- **devicechange touches MIDI too (M4).** The debounced devicechange handler
  drops the MIDIAccess cache + fires one silent rescan when MIDI is unattached
  (runs even pre-session); the audio-recovery half stays `isRunning`-gated.
  Detach/BLE-drop now restore the mic meter when the mic is actually usable.
- **`sysex:true` only on Apple mobile.** Boot-time `requestMIDIAccess` is
  `{sysex:false}` everywhere except iPad/iPhone Web MIDI Browser, where BLE-MIDI
  requires sysex. This stops Chrome from surfacing a SysEx permission prompt on
  every page load.
- **WMB quirk-pass (`state!=='connected'` loose attach) is Apple-mobile only.**
  On desktop / Android the spec-strict pass is enough; a loose attach there
  could grab transient pre-init ports (IAC Driver mid- bringup, USB still
  negotiating descriptors).
- **Visual reflection runs without a session.** `onMidiNoteOn` always updates
  `midiState.activeNotes` + the chord-window reducer so the on-screen keyboard
  lights up even before ▶ Start. Flow / combo / particle bursts / quality
  histories stay gated on `state.running`.
- **Mic muting follows the RESOLVED source, for the whole time it is MIDI.**
  Both `mic-pipeline.ts` and `game-state-update.ts` mute mic-driven visuals +
  history pushes whenever `isMidiActive()` (see the input-source section above —
  this used to be `midiInput.enabled`, which made a mic-pinned player's own
  playing invisible). The previous "MIDI active within 2 s" window let mic data
  leak back in during silent gaps between presses; a plain resolved check does
  not.
- **Reconnect is always one-shot polling.** `detach` (Web MIDI) and
  `onGattDisconnect` (BLE-MIDI) both `startMidiAutoRescan()` so a hot-replug
  recovers without user action. The poller self-stops the moment anything
  re-attaches.
- **Auto-rescan during practice still enumerates.** `isPaused()=true` (=
  `practice.enabled`) skips only the periodic `ensureAccess(true)` call (=
  force-fresh `MIDIAccess` re-request, the source of dt=50 ms frame spikes per
  server.log 03:52). Plain enumeration via the cached access still runs so
  mid-practice hot-plugs recover.
- **`attach()` respects BLE.** If `bleMidi.connected`, attach skips so a
  parallel Web MIDI port can't silently overwrite the BlePortMarker.
- **`attach()` binds the dispatcher before flipping `enabled`.** Mic pipeline
  mutes itself the instant `enabled` flips; the old ordering left a tiny window
  where a note-on between `enabled=true` and `onmidimessage=handler` was
  silently dropped.
- **Practice cursor needs `state.running` AND `practice.enabled`.** A press
  while practice is enabled but the session is paused (settings panel,
  post-section result card) no longer phantom-advances the cursor.

## The game frame runs for EVERY input (2026-09-16)

**Free play on a MIDI keyboard showed nothing.** Measured in the built bundle
with a fake keyboard: 120 notes took the internal flow to 100 and the combo to
120 while the gauge on screen stayed at **0**, no encouragement ever fired, the
stage stayed at 0 at flow 100, quality read **0 %** (so four of the eleven
quests could never complete and the "next quest" label froze on the first of
them), the "keep going" countdown never appeared, and after the player stopped
**nothing decayed** — the aurora and flowers stayed at maximum forever. Only the
canvas background moved, because it reads `state.flow` directly, which is why it
went unnoticed.

The cause was structural. Everything after the mic analysis — flow decay, the
stage, the quality recompute, the session-confidence machine, the HUD — lived
inside `updateGameState`, and `mic-pipeline` skips that call whenever
`state.micSuspended`, which is **every** MIDI session. Practice had hit the same
wall once and been patched locally ("v13: MIDI-only practice … must still
tick"); free play never had. Underneath that, the flow/combo rules existed
**three** times: a tested reducer in `@piano/core` (`applyFlowEvent`, used by
nothing), a hand copy in the mic reducer, and another in `midi-handlers` that
had drifted (a >3 s gap reset the combo to 1 there and kept 60 % on the mic).

Now:

- **Two entry points, one game.** `updateGameState` (a mic frame) and
  `updateGameStateWithoutMic` (no mic — MIDI, or no input yet) both end in the
  same stage + HUD step, and the mic pipeline's no-mic branch always calls the
  latter. Practice keeps its own tick alongside it.
- **One flow reducer.** Both paths drive `PianoCore.applyFlowEvent`, with rules
  from ONE builder (`buildFlowMeterOptions(CONFIG)`), so "combo" means the same
  thing from a keyboard and a microphone. `midiNote` now honours the combo
  window; the literals that lived in code (`1.5` warm-up boost, MIDI
  `1.0 + v × 1.8`) are CONFIG entries.
- **"Is the player making sound?" without a mic** mirrors the mic's answer: a
  struck note counts for `ONSET_GATE_DURATION_MS` (the mic's gate), a held key
  or pedal for as long as it is held (`sustainTick` holds the silence clock
  without adding gain — a MIDI note pays its gain when struck, so holding must
  not out-earn playing). Mic-sourced `activeNotes` entries are excluded: they
  expire on their own and must not keep a keyboard session "playing".
- **The session machine owns `sessionState` for MIDI too.** `onMidiNoteOn` used
  to force `performing` and bump the confidence on every press, because the
  machine never ran without a mic — so a keyboard player could never fall back
  out of `performing`. That override is gone.
- **`comboDecayAccum` is declared in the initial state.** The old reducer
  guarded it with `|| 0`; the shared one does `+=`, and an absent field becomes
  `NaN`, after which the combo silently never decays.

**Encouragement cooldown (same pass).** `ENCOURAGEMENT_COOLDOWN_MS` (8 s) had
shipped since v9 and nothing read it, so every dip-and-return re-fired the
banner AND its full-screen effect — and a phrase break keeps 60 % of the combo,
so that happened at every phrase. `EncouragementOptions.cooldownMs` now
suppresses **repeats only**: a tier higher than anything celebrated in the
window always fires, so a fast climb (3 → 8 → 15 → 25 in a few seconds) is still
celebrated rung by rung. Fixing the MIDI HUD without this would have unleashed
exactly that spam on every keyboard phrase.

**Deliberately unchanged: the noise penalty's flow term.** `FLOW_NOISE_PENALTY`
is a rate, applied as `rate × one frame's dt` once per 300 ms cooldown — about
0.05 flow per firing, effectively nothing. The noise that trips it is usually
someone talking, and a gauge that drains while a child is spoken to reads as a
scold, so the behaviour stays and the option's doc now says what it really does.
The combo penalty is the part that bites.
