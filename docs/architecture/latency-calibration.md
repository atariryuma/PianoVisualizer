# Latency calibration

> Background and history for a rule summarised in
> [`CLAUDE.md`](../../CLAUDE.md). The rules there are binding; this file
> explains why they exist and how they were found. Moved here verbatim on
> 2026-12-05.

## Latency calibration (2026-07-25) — one offset, measured on the input you play

The app compensates audio latency with a SINGLE `audioOffsetMs`. That is the
right count here, and the reasoning matters because the genre's usual answer is
two:

- The recommended standard is **two** offsets — input, and audio/video — because
  three delays (input / audio / video) are not independently distinguishable: a
  player cannot tell "big input + small A/V" from "small input + big A/V". Some
  games ship **one** (PolyrhythmMania folds input latency into the audio
  offset); arcade titles ship two (CHUNITHM's Offset A / Offset B).
- **We need one.** There is no separate video path — the lane is drawn from the
  same clock as the audio — and input latency is negligible on both paths:
  BLE-MIDI measures **3-6 ms** (iOS's minimum connection interval is 11.25 ms),
  and the mic path already carries its own `MIC_INPUT_LATENCY_MS` for detection
  lag. A second offset would be a mechanism for a 5 ms term.

**Calibrate on the input the player actually plays.** Rocksmith calibrates from
the guitar; Rock Band calibrates per instrument. Screen touch costs 20-50 ms
against BLE-MIDI's ~5 ms, so measuring by touch and then playing on the keyboard
bakes that difference in permanently. It also makes the player's own consistent
bias cancel, since the same person on the same input produced the number — and
an offset is explicitly a subjective "feels on time to me" value, not a physical
constant.

`latency-calibration.ts` therefore:

- **Locks the source at `start()`** (`isMidiAttached()` → `'midi' | 'touch'`)
  and enforces it per tap. A mixed run would blend two transport paths into one
  median that describes neither. A wrong-input press is answered with a nudge
  (`calibrateUseKeyboard` / `calibrateUseTouch`) rather than ignored, because a
  tap that silently does nothing reads as a broken button. MIDI presses during
  calibration are consumed by the dispatcher so they are never also scored.
- **Rejects an inconsistent run** instead of storing its median
  (`MAX_TAP_MAD_MS` 45, on the median absolute deviation — robust to one
  mistimed tap the way the median is). Rock Band's sensor auto-calibration lands
  within ~5-10 ms and human tap jitter is 10-40 ms, so a wider spread means the
  taps were not locked to the click. Storing that median would put the player
  permanently off-beat with no clue why.
- **Stamps the measurement with its input AND output route**
  (`prefs.audioOffsetSource` / `audioOffsetRoute`). "Recalibrate whenever you
  change speakers or headphones" is the standard advice; because
  `AVAudioSession` gives us the route name, the settings panel DETECTS the
  change and says so (`audioOffsetStaleFmt`) rather than leaving it in
  documentation.
- **Logs the result** via `console.log` (`[Calibrate] offset=… MAD=… input=…`).
  Not `remoteLog`: the native build hard-disables that for App Store compliance,
  but Capacitor forwards console to the device log — which is where the answer
  is needed. Before this, the only way to find out what a calibration produced
  was to pull localStorage off the device.

**Auto-detect is dead on Apple platforms without the native bridge.** WebKit
returns 0 for `AudioContext.outputLatency` in every iOS browser and in
WKWebView, so `pickAudioOffsetMs` fell through to its default and every iPad
user started ~170 ms out of sync. `capacitor-piano-midi`'s `getAudioLatency()`
reads `AVAudioSession.outputLatency` + `ioBufferDuration` instead, and
`start-practice-section` prefers it. Caveats worth knowing:

- A reported **0 means "not measured", never "0 ms device"** — the settings
  panel says so explicitly (`audioOffsetUnmeasurable`) instead of printing "0
  ms", which is what made a tester ask whether a 210 ms offset was normal.
- For **Bluetooth A2DP the OS under-reports**: a real GO:PIANO88 route measured
  126.8 ms from the OS while the player needed ~240 ms. The remaining gap is the
  codec + remote-device buffer, which is why calibration (which measures what
  the player actually hears) has the last word and the OS value is only a seed.
- The ceiling is **400 ms** in all three paths (`pickAudioOffsetMs`'s clamp, the
  slider `max`, `OFFSET_MAX_MS`). It was 200, which is _inside_ the range
  Bluetooth output occupies — so a Bluetooth user was clamped and could not
  correct their own latency in any of the three.
