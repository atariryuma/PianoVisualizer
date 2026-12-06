# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with
code in this repository.

## Project Overview

Piano Visualizer is a real-time piano practice app for **learners of any age** —
originally designed for upper-elementary children, and the kid-safe design (see
the banned-list below) is retained as a product value ("the honest, no-ads,
no-tracking, on-device practice app") for a broad audience of beginner-to-
intermediate self-learners, students, and teachers. It uses microphone audio
analysis (YIN pitch detection + multi-feature onset gating) and Web MIDI to
detect piano notes, then renders responsive visual effects on a canvas. The UI
is trilingual (EN / 日本語 / Deutsch).

**Release strategy (2026-07-20): iOS-first, App Store 4+ / Education category —
NOT the strict "Kids" category.** Rationale: the Kids category's requirements
(mandatory parental gates, no third-party analytics/ads, COPPA age-gating) are
heavy, and this app collects essentially no data (on-device processing, no
accounts, no third-party SDKs, no runtime fetch of an external catalog), so a 4+
Education listing keeps compliance light while broadening the audience — without
giving up the kid-safe design. Keep the banned-list; keep "no ads / no tracking
/ audio stays on device" as the headline promise.

Version: **1.0** is the store marketing version (iOS `MARKETING_VERSION`).
Internal package/dev version tracks separately in `package.json` (0.14.x).

## Gamification: banned-list (kid-safety)

Empirical reviews (Veiga et al. 2025; arXiv 2412.05039 dark-patterns in mobile
games; Frontiers Educ 2024) consistently rank these patterns as the highest-harm
mechanics for under-13 users. **Do not add any of them**, even when the request
looks reasonable:

- **FOMO timers** ("offer expires in 23:59", limited-time rewards on
  songs/stamps). Time pressure flips intrinsic motivation extrinsic.
- **Public leaderboards with named ranks**. Social-pressure ranking doubles the
  streak-shame harm for kids 9-12.
- **RNG / loot-box / gacha mechanics**. Every stamp/seal predicate is
  deterministic. A kid must be able to _see and chase_ the goal.
- **Daily streak with loss/shame copy**. Use lifetime-days counters or
  best-streak (non-decreasing). Streak counters that decrement carry a measured
  harm score (Hanus & Fox 2015; Decision Lab "Streak Creep").
- **False-progress** (bars that never complete, infinite metas with no defined
  finish). Every progress bar must resolve to a reachable end.
- **Surveillance-style parent monitoring**. Földi 2024: passive parent
  monitoring flips kid motivation extrinsic. Any family/share surface must be
  _kid-initiated_, not parent-pulled.
- **Performance-contingent rewards**. Deci/Koestner/Ryan 1999: stamps on
  "perfect" gate intrinsic motivation. Reward attempts, improvement, and
  milestones instead. (Current stamps already follow this.)
- **Variable-ratio reinforcement on core progression**. Acceptable as decorative
  _celebration_ (visual effects), but never as gating.

## Repository structure

The repo is a pnpm workspace; **`packages/web` is the production entry**. Phase
0e retired both the repo-root 3-file shell and `legacy-app.js`. The browser app
boots from [`packages/web/src/main.ts`](packages/web/src/main.ts) into
[`packages/web/src/shell/shell-bootstrap.ts`](packages/web/src/shell/shell-bootstrap.ts).

**Engine + shell extraction status (2026-05-13)**: `@piano/core` holds the
DOM-free engine, and `packages/web/src/shell/shell-*.ts` holds the typed browser
composition layer. `pnpm verify` covers lint, typecheck, the core and web test
suites, and the Vite web build.

**Type-narrowing status (2026-12-06)**: `packages/web/src/shell/shell-*.ts`
contains no `as any` and no `as never` (`dom-wiring.test.ts` keeps it at zero):
a cast in the composition layer hides a mismatch between two modules, so fix the
declaration on one side instead. What remains loose is `any` in declared types,
mostly factory result pass-throughs (`Tone: any`, `osmdAdapter: any`,
`audioScheduler: any`).

```text
piano-visualizer/
├── packages/               # ★ Monorepo source of truth
│   ├── core/               # Pure-TS engine (DOM-free, testable, shared)
│   ├── web/                # ★ Vite PWA shell — production entry
│   │   ├── index.html      # Web app shell
│   │   ├── public/         # manifest + icon + assets/
│   │   ├── src/
│   │   │   ├── main.ts     # Module entry — pins Tone + core globals, boots shell
│   │   │   ├── app.css     # Import list only: the parts, in cascade order
│   │   │   ├── styles/     # The stylesheet's 12 parts (base … touch)
│   │   │   ├── shell/      # Composition: shell-bootstrap, shell-*, config, DOM bag
│   │   │   ├── audio/      # Mic lifecycle + pipeline, AGC, onset, calibration
│   │   │   ├── midi/       # Web MIDI, BLE, dispatch, native polyfill
│   │   │   ├── game/       # Free-play state, HUD, quests, session
│   │   │   ├── practice/   # Sections, lane, scoring, result card, song panel
│   │   │   ├── score/      # OSMD adapter + cursor, note extraction, built-ins
│   │   │   ├── library/    # Added songs: store, UI, bundled catalog
│   │   │   ├── sync/       # Cloud sync engine, Google provider, backup
│   │   │   ├── render/     # Render loop, quality governor, particles, viewport
│   │   │   ├── ui/         # Settings, journal, modals, sliders, touch
│   │   │   └── dev/        # Dev mode, diagnostics, remote log
│   │   └── tests/          # Same folders as src/, plus contracts/ + support/
│   ├── mobile/             # Capacitor 6 wrapper (iOS + Android)
│   ├── auth-broker/        # Web sign-in relay (Cloudflare Worker, stateless)
│   └── plugins/
│       └── capacitor-piano-midi/   # Native MIDI plugin (Swift + Kotlin)
│
├── gen_cert.ps1            # Windows mkcert wrapper → cert.pfx + rootCA.cer
├── gen_cert.sh             # Mac / Linux mkcert wrapper (same outputs)
├── https_server.mjs        # Node HTTPS server (port 8443) — cross-platform,
│                           # used by `pnpm serve`
│
├── docs/
│   ├── architecture/       # Background + history behind the rules in this file
│   ├── DEV-SETUP.md        # Certificates, HTTPS dev server, iPad trust
│   ├── PRIVACY.md          # Privacy policy (App Store + Play Store)
│   ├── COMPLIANCE.md       # Submission checklist (4.7 / 5.2.3 / Kids etc.)
│   └── LICENSES/           # Per-score PD documentation
│
├── .github/workflows/      # CI/CD (web + iOS + Android)
└── package.json            # pnpm workspaces root
```

## DOM wiring: silently dead controls

Adding one control touches **five** places: `index.html`, the `DomBag`
interface, `DOM_BAG_IDS`, the consuming module's own `*Dom` interface, and the
`createXxx({ dom: ... })` call site. Miss the fifth and nothing complains: the
control compiles, ships, passes unit tests, and is inert on the device.

- [`dom-wiring.test.ts`](packages/web/tests/contracts/dom-wiring.test.ts) audits
  every call site; keep it passing (it asserts it matched ≥5 call sites).
- **Name a module's dom fields after the ids and pass the bag**: `dom: DOM` (the
  settings panel) or `pickDom(DOM, ...)`. Don't rename at the call site.
- **Don't mark a shipped control optional.** Use `x: HTMLElement | null`
  (required, nullable), not `x?:`.
- **Never cast a whole deps object (`} as any)`).** It disables deps
  type-checking and hid real bugs every time one was removed. There are none
  left and the audit fails on a new one; cast one property if you must.
- **`DomBag` carries the real element type** (`HTMLButtonElement`,
  `HTMLInputElement`, `HTMLCanvasElement`; `HTMLElement` for the rest), checked
  against the tag in `index.html` by the audit. So `dom:` needs no cast: declare
  the type the module needs in its `*Dom` interface and pass the bag.

Background:
[`docs/architecture/dom-wiring.md`](docs/architecture/dom-wiring.md).

## Single source of truth: packages/web

Phase 0e retired `legacy-app.js` on 2026-05-09. The flow is:

- `packages/web/src/main.ts` — module entry. Imports Tone and `@piano/core`,
  pins them to `globalThis` for diagnostics, clears stale pre-Vite caches, then
  calls `ShellBootstrap.boot()`. OSMD and JSZip load later through
  `vendor-lazy.ts` (see "Load + render budget").
- `packages/web/src/shell/shell-bootstrap.ts` — the high-level composition point
  for state, DOM bags, shell factories, modal routing, dev-mode hooks, and start
  buttons.
- `packages/web/src/shell/shell-*.ts` wire one area each; the focused modules
  they wire live in the area folders (`audio/`, `midi/`, `practice/`, …).
- **Folder rules** (2026-12-06, when 111 flat files were sorted): a module goes
  in the folder of the thing it is about, and its test in the same folder under
  `tests/`. `shell/` is composition and configuration only — no feature logic.
  Tests that pin a repo-wide rule instead of one module go in
  `tests/contracts/`. Source-level audits find files by bare name through
  `tests/support/source.ts` (`readSrc('shell-audio.ts')`), so moving a module
  does not silently retire its contract; keep file names unique across folders.
- `packages/web/src/app.css` — the import list for `src/styles/*.css`, in
  cascade order (Vite inlines them into one file). **Order is behaviour**: add a
  rule to the part it belongs to, never to `app.css` itself, and keep
  `touch.css` last (`corner-stack.test.ts` pins both).
- `packages/web/public/` — static assets (`manifest.json`, `icon.svg`,
  `assets/*.{mxl,xml}`) copied through unchanged at build time.
- `pnpm build:web` → `packages/web/dist/` is the deployable output.

When making changes, decide:

- Hot bug fix or new feature on existing behavior → edit the focused module in
  its `packages/web/src/<area>/` folder, `shell/shell-bootstrap.ts` if it is
  composition only, and the matching part in `packages/web/src/styles/` for
  styling.
- New abstraction or platform-specific code → edit `packages/*` and document the
  web/mobile call sites that need it.

The 9000-line `piano-visualizer.html` monolith was split into a 3-file shell on
2026-05-05; that 3-file shell was retired into `packages/web` on 2026-05-06 once
35 modules were extracted into `@piano/core`.

## Running the Application

HTTPS is required (microphone, Service Worker). Certificates come from
[mkcert](https://github.com/FiloSottile/mkcert): `./gen_cert.sh` (Mac / Linux)
or `powershell -File gen_cert.ps1` (Windows) writes `cert.pfx` + `rootCA.cer`;
`pnpm serve` builds and serves `packages/web/dist/` on port 8443 with
`https_server.mjs` (Node, any OS) and writes `server.log`. Re-run the cert
generator when the LAN IP changes. An iPad trusts the dev server once by
installing `https://<host-ip>:8443/rootCA.cer`.

Node and pnpm are pinned (`.nvmrc`, `package.json#packageManager`):
`nvm use && corepack enable`. Shared Claude Code permissions are in
`.claude/settings.json`; per-machine ones in the gitignored
`.claude/settings.local.json`; playbooks in `.claude/skills/`.

Full walkthrough: [`docs/DEV-SETUP.md`](docs/DEV-SETUP.md).

## Building

> **Deploying to a device: `pnpm deploy:ios`.** `pnpm verify` ends at
> `build:web`, which writes `packages/web/dist` — but `cap run ios` ships
> `packages/mobile/dist`, refreshed only by `build:mobile`. Running them
> separately puts a STALE bundle on the device and every observation from that
> session is worthless. (Compounding it, until 2026-07-25 `@piano/mobile#build`
> declared package-relative turbo `inputs` while actually compiling
> `packages/web` — so even `build:mobile` returned a cache hit after a
> web-source change.) Both are fixed, and rather than documenting "never use
> `cap:ios` alone", **`cap:ios` / `cap:android` now build first themselves** —
> the footgun is gone instead of being annotated.

```bash
pnpm install
pnpm build:web                 # → packages/web/dist/
pnpm --filter @piano/web dev   # vite dev server (port 8443) for HMR
pnpm serve                     # build:web + node https_server.mjs (any OS)

pnpm build:mobile              # → packages/mobile/dist/ + cap sync
pnpm deploy:ios                # build, sign, install + launch on the connected device
                               #   (--device <udid> if several; --sim for a simulator)
pnpm cap:ios                   # alias for deploy:ios
pnpm cap:open:ios              # just open the Xcode project (no build)
pnpm cap:android               # ⚠ fails until `cap add android` is run — the
                               #   Android host app is not generated yet
```

## Input: MIDI and microphone

Full reasoning, the decision table and the history of each rule:
[`docs/architecture/input-and-midi.md`](docs/architecture/input-and-midi.md).
**Read it before changing anything in the MIDI, mic-lifecycle or game-frame
modules.**

**Platforms.** Desktop Chrome / Edge: full Web MIDI (USB, and BLE on Chrome).
Android Chrome: USB MIDI only. iPad / iPhone browsers: no Web MIDI at all
(WebKit) — mic only, or the third-party Web MIDI Browser app. Native iOS app:
CoreMIDI through `capacitor-piano-midi`, exposed to the shell by
`native-midi-polyfill.ts` as `navigator.requestMIDIAccess`. Bluetooth keyboards
are paired through the app's ⚙ → Bluetooth button (the OS sheet), never through
iOS Settings → Bluetooth.

**Two facts, two readers.**

|                            | question                 | who answers                     |
| -------------------------- | ------------------------ | ------------------------------- |
| `midiInput.enabled`        | is a keyboard connected? | hardware (attach/detach, BLE)   |
| `ShellMidi.isMidiActive()` | are we listening to it?  | `prefs.inputSource` × `enabled` |

- **Read the right one.** Hardware concerns (rescan policy, BLE takeover,
  `verifyAlive`) read `midiInput.enabled`. Everything asking "which device is
  the player playing" reads `isMidiActive()`: `mic-pipeline`, `practice-tick`,
  `game-state-update`, `intro-hint-ui`, `midi-dispatch`, `shell-practice`,
  `mic-lifecycle`, `latency-calibration`.
- The pure resolver is `resolveInputSource` / `describeInputSource` in
  [`input-source.ts`](packages/core/src/state/input-source.ts). "Did the player
  pin this source?" is `PianoCore.isPinnedTo(pref, source)` — one predicate, one
  name. "Is any input live?" is `InputSourceStatus.waiting` — the meter, the
  pill and the intro hint all read it.
- `auto` (default) follows the hardware. An explicit choice overrides it in both
  directions and persists (`prefs.inputSource`).
- **Pinned `midi` never silently falls back to the mic**; the UI says "waiting
  for a keyboard".
- **The selected source IS the input — no half-state.** With the mic pinned, a
  MIDI note-on is dropped at `midi-dispatch` (not scored, not shown). Note-off
  is never gated, or a switch mid-press strands a lit key.
- The port stays bound when ignored; `attach()` / `detach()` move the mic only
  when the resolved source agrees; a connected-but-ignored keyboard is stated
  out loud in the UI.

**Startup** (`mic-lifecycle.decideInitialInputMode`, once, from `initAudio()`):

- The MIDI probe runs before the mic is touched, but is **skipped when the mic
  is pinned** and otherwise **bounded** by `MIDI_PROBE_TIMEOUT_MS`.
- `initWebMIDI()` is idempotent by **sharing its promise**, not by returning
  early.
- **The play screen does not wait for the microphone.** `initAudio()` must not
  await `decideInitialInputMode()`, and nothing may await the MIDI probe in
  front of ▶. `micSuspended` is true while the decision is in flight. Pinned by
  `boot-session.test.ts` and `startup-contract.test.ts`.
- A "foreign iOS wrapper" (Web MIDI Browser) skips the mic under `auto`; **our
  own native app must never match that test** — use
  `isNativeMidiPolyfillInstalled()`.
- `resume({explicit})`: a player's explicit 🎙️ choice outranks
  `micIntentionallySkipped`; a successful acquire clears the flag.
- Diagnostics are `console.log` (`[INPUT] …`, `[AUDIO] mic ready in …`), because
  the native build disables `remoteLog`.

**MIDI pipeline invariants.**

- `initWebMIDI()` runs at the end of `boot()`, not lazily; `reconnectKnownBle()`
  follows it.
- The dispatcher binds to **every** eligible input (`boundPorts`);
  `midiInput.port` is only the display anchor. Mirrored events die in the 30 ms
  dedupe.
- Every BLE GATT handshake is timeout-wrapped; a drop tears down, restores the
  mic and retries with backoff.
- `devicechange` also drops the MIDIAccess cache and rescans once when MIDI is
  unattached.
- `sysex:true` and the loose `state !== 'connected'` attach are **Apple-mobile
  only**.
- Visual reflection of MIDI runs without a session; flow, combo, bursts and
  histories stay gated on `state.running`.
- Mic-driven visuals and history are muted for the whole time the resolved
  source is MIDI (no "recent MIDI" time window).
- Detach and BLE drop always start the one-shot rescan poller; during practice
  it still enumerates but skips the force-fresh `MIDIAccess` request.
- `attach()` skips when `bleMidi.connected`, and binds the dispatcher **before**
  flipping `enabled`.
- The practice cursor advances only when `state.running` **and**
  `practice.enabled`.

**The game frame runs for every input.** `updateGameState` (mic frame) and
`updateGameStateWithoutMic` (MIDI, or no input yet) end in the same stage + HUD
step; the mic pipeline's no-mic branch always calls the latter. Both drive ONE
flow reducer (`PianoCore.applyFlowEvent`, rules from
`buildFlowMeterOptions(CONFIG)`). The session-confidence machine owns
`sessionState` for MIDI too. Every state field is declared in the initial state
(an absent `comboDecayAccum` becomes `NaN`). The encouragement cooldown
suppresses **repeats only** — a higher tier always fires. The noise penalty's
tiny flow term is deliberate (a gauge that drains while a child is spoken to
reads as a scold).

## Architecture

### Audio Pipeline

```text
Microphone → getUserMedia (AGC/noise suppression disabled, 48000 Hz forced)
  → GainNode (Software AGC)
    → Main AnalyserNode (FFT 4096, smoothing 0.82) — pitch detection + visualization
    → Onset AnalyserNode (FFT 2048, smoothing 0.15) — transient/onset detection
```

Sample rate is locked to 48000 Hz at AudioContext creation to dodge the AirPods
24/48 sample-rate flip (WebKit Bug 154538). On `devicechange` (headphone
plug/unplug) the entire AudioContext is closed and recreated — `suspend/resume`
alone is unreliable on iOS WKWebView per WebKit Bugs 237878 and 261554.

### Detection Layers (evaluated every frame)

1. **YIN Pitch Detection** — time-domain autocorrelation algorithm detecting
   piano notes (25–5000 Hz). Uses CMNDF with parabolic interpolation.
2. **Multi-Feature Onset Gate** — 5-condition classifier using spectral flux,
   spread, flatness, crest factor, and harmonicity. Prevents sustained noise
   from registering as notes. Gate stays open for `ONSET_GATE_DURATION_MS` after
   a valid onset.
3. **Harmonicity Gate** — checks energy at integer-ratio harmonics of the
   detected fundamental. Piano has strong harmonic partials; voice/speech does
   not. Rejects non-piano audio.
4. **Session Confidence Layer** — sliding-window state machine
   (`waiting → warmup → performing`) that requires sustained piano detection
   before enabling full game mechanics.

### Performance tier

`PERF_TIER` is detected at startup from `navigator.deviceMemory`,
`hardwareConcurrency`, and UA hints. Maps to `PERF_PROFILE`:

- **low** (iPad 10, low-end Android): 400 particles, no shadowBlur.
- **mid** (iPad Air 4+ / mid-range Android): 600 particles, shadowBlur on.
- **high** (M-series iPad / desktop): 1200 particles, shadowBlur on.

Override via `localStorage.pianoViz_perfTier = 'low'|'mid'|'high'`.

### Load + render budget (2026-12-05)

**OSMD and JSZip are code-split; nothing on the boot graph may import them
statically.** `main.ts` used to import both just to pin them on `globalThis`,
which put OSMD's 1.2 MB (320 KB gzip) download + parse + execute in front of
first paint on every launch, free play included. They now load through
`vendor-lazy.ts` (`loadOsmd` / `loadJSZip`, one shared promise each, failures
not cached) on first score open, and `warmVendorChunksWhenIdle()` fetches them a
few seconds after boot. Measured at 6x CPU throttle: JS before `load` 619 → 274
KB gzip, DOMContentLoaded 1765 → 502 ms. `render-quality.test.ts` fails on a
static import in main / shell-bootstrap / shell-osmd / shell-user-library.
**Tone stays static on purpose**: ~25 modules read it synchronously and
`Tone.start()` must run inside the unlocking gesture on iOS.

**Render quality is measured, not guessed.** `PERF_TIER` is a boot-time guess
from cores / memory / UA and is wrong on PCs in both directions.
`quality-governor.ts` watches real frame times and `render-quality.ts` maps a
level to cost: 0 = the tier's values (the only level a device holding its frame
rate ever sees), 1 = no shadowBlur + particles x0.6 + lane backgrounds as solid
bands (`flatFills`), 2 = canvas backing store capped at 1.5x, 3 = capped at 1x +
particles x0.35, 4 = 0.75x, 5 = 0.5x + particles x0.25 (drawn small, upscaled by
the browser). Rules:

- **Without a GPU the cost is pixels shaded, and a gradient fill is the worst
  kind** (old PCs; Linux with a blocklisted driver). Measured at 1920x1080, no
  GPU, 6x CPU throttle: practice 11 → 57 fps, free play 20 → 57 fps. Two fills
  were almost all of it: the centre glow filled the whole canvas with a radial
  gradient (now only the square the halo reaches — identical picture), and the
  two lane backgrounds (bands at level ≥ 1). **Never `fillRect` a screen-sized
  area with a gradient per frame**; bound it, band it, or cache it.
- **Never draw text per particle per frame.** The ♪ particle set a new font size
  and called `fillText` for every particle on every frame, so the browser shaped
  and rasterized the glyph again each time: 47 % of the frame under dense
  playing, WITH a GPU, and no quality level sheds it. It is now one sprite per
  colour, scaled with `drawImage` (`getNoteSprite` in `particles.ts`). Measured
  with a GPU at 6x CPU throttle, 2560x1600, a chord every 90 ms: 11 → 60 fps.
  Idle free play never showed this — **measure the peak** (stage 6, aurora,
  bursts), not the title screen.
- **A shape drawn many times a frame is one picture, stamped.** Stars, flowers
  and the ♪ are sprites per colour (`drawShapeSprite`, `getNoteSprite`); the
  resting keyboard is one picture and only pressed or hinted keys are painted
  over it (`getRestingKeyboard`); the free-play chord name is a sprite. No
  `save()` / `restore()` per particle: one pair wraps the loop.
- **Never build a gradient per object per frame.** A new gradient makes the
  rasterizer build its colour ramp again: four key beams 20 px wide cost more
  than the aurora. A beam is one stretched picture per colour (`getBeamSprite`).
- **A big soft layer is repainted a few times a second and copied 1:1 in
  between** (`cached` on `drawAurora` / `drawCenterGlow`, on at level ≥ 1).
  Measured without a GPU, per full-screen layer and frame: a 1:1 copy 0.8 ms, a
  gradient fill 4–5 ms, **a small picture stretched with smoothing 6 ms**. So
  the cached picture has the canvas's own pixel density (`deviceScaleOf`) — a
  quarter-size one stretched to fit was tried and cost more than the gradients
  it replaced. Filling a shape with a ready-made picture (a clip, or a pattern)
  was tried too and costs what the gradient costs: only an unscaled rectangle
  copy is cheap. The aurora repaints 15 times a second. The halo's picture is at
  full strength and the copy applies the strength, so it repaints only when its
  **size** has moved by more than 4 %. Two layers never repaint on the same
  frame (`claimLayerRepaint`).
- **Ripples are capped by the quality level** (`rippleCap`: 64 → 12). A ripple
  is a wide stroked circle that grows with the screen; 22 of them were over a
  quarter of the frame at 1920x1080 without a GPU. Over the cap the oldest go:
  the note just played always shows its ripple.
- Together (2026-12-06, no GPU, 6x CPU throttle, a chord every 90 ms at the top
  stage): 1366x768 33 → 60 fps (30 → 12 ms a frame), 1920x1080 25 → 60 fps (40 →
  15 ms); with a GPU the frame's work fell by a third. When measuring, read the
  main thread's task time per frame, not only fps: fps moves in whole missed
  frames and hides a 3 ms win. Runs drift by a few ms as the machine warms up,
  so compare two builds in alternating runs.
- the aurora bands close where their gradient ends (`H * 0.7`), not at the
  bottom of the screen;
- a first launch with a CPU rasterizer (`detectSoftwareRenderer`: llvmpipe /
  SwiftShader / a refused WebGL context) starts at level 3; a stored level,
  including a measured 0, outranks the guess;
- the lane reads glow and `flatFills` live each frame (`getUseShadow` /
  `getFlatFills`), not the value at construction;
- judged per 1 s window on the SHARE of slow frames (>22 ms), so one long frame
  (score load, GC) never steps; down after 3 bad windows, up after 30 clean
  ones, and a failed step up is latched for the session;
- a metronomic 30 fps that no level changes is a refresh cap (iOS Low Power
  Mode): full quality is restored and the governor stands down;
- the settled level persists in `localStorage.pianoViz_renderQuality`;
- drawing is in CSS px under `setTransform(dpr)`, so the DPR cap needs no
  coordinate changes. Never read `devicePixelRatio` for the play canvas outside
  `createCanvasResize`.

Runtime JS was already ~0.5 ms/frame unthrottled; the cost on weak hardware is
fill rate, which is why the levels shed glow and pixels rather than logic.

### Software AGC

Custom gain control via `GainNode` (browser's built-in AGC is disabled).
Smoothly adjusts gain between 1×–40× to normalize quiet/loud pianos. Voice
suppression: if multiple consecutive onsets are rejected (non-piano), AGC
temporarily limits max gain to prevent amplifying speech.

### Game Systems

Details, research basis and DOM ids:
[`docs/architecture/game-systems.md`](docs/architecture/game-systems.md) and
[`docs/architecture/practice-progression.md`](docs/architecture/practice-progression.md).

- **Flow meter** (0–100) rises with good notes and decays in silence. **Combo**
  = consecutive notes within `COMBO_WINDOW_MS`. **Stages**: 6 visual tiers by
  flow. **Quality** = rhythm regularity + dynamics + pitch stability (40/35/25).
- **One judgement vocabulary, untranslated**: PERFECT / GREAT / GOOD / MISS,
  `✗ C4`, `HOLD LONGER` / `HOLD SHORTER` in every locale. Labels and colours
  come from `TIMING_TIER_STYLE` in `@piano/core`, not from `t()`. Everything
  that is not a momentary verdict stays localized.
- **`JudgeTally` (`practice.judge`) is the single source** for everything the
  player is shown — live chips, lane HUD, result breakdown. It is reset **in
  place** at section start; the result snapshot holds a **copy**. The continuous
  score sums feed only the star maths.
- Per-note feedback: timing on press (chip + celebration at the pressed key),
  length on release (its own lower band). Chips ride the note's key x in two
  bands and are throttled **per channel** (`PRESS_CHIP_CHANNEL` /
  `RELEASE_CHIP_CHANNEL`). Effects stay soft; `spawnRipple` is pool-capped.
- Lane: beat grid, three symmetric judgement bands and the hit-error bar are
  drawn from the **active** `JudgeProfile`. The live HUD (combo above the hit
  line, judgement panel top-right) is rhythm-only and allocates nothing per
  frame; guided / listen pass `null`.
- Rhythm-game conventions already in place: resume rewinds about 2 beats (guided
  exempt), ↻ quick restart, note speed changes lookahead only, a wrong MIDI
  press breaks the combo and counts as an extra press without lowering the
  score, (so FULL COMBO needs no miss AND no extra press; ALL PERFECT is about
  the notes only), per-song option memory, loop laps with a shortened count-in.
- Result card: judgement breakdown with spread and lean (says nothing below the
  sample floor), one strength + one next step (`pickSectionFocus`; a clean ★3
  gets none), an optional self-assessment that is **never stored**, and a growth
  chart with **no "you went down" branch**.
- Pre-flight scaffold above Start after repeated misses
  (`needsPreflightScaffold`, `planSectionScaffold`), with a one-tap apply.
- **Progression** (fewer locks, better signposts): the tempo ladder is **per
  section** (read it through `sectionTempoUnlocks`); a song's speed is the
  **slowest** section's ceiling; the ladder goes both ways through one button
  (`#resTempoShift`); **sections are never locked** — `pickPracticeTarget`
  recommends unplayed → weakest → whole song without naming a weakness; return
  stamps reward coming back on another day; do not add more volume stamps.
- **Full-song challenge**: unlocks at ★1 on every part, stored under the
  pseudo-section `FULL_SONG_SECTION_ID = '__full'`, counts toward star totals.
  `libraryMastered` is the true 100 % (every song platinum and every full run
  ★3).
- **Song panel: ▶ Start is always on screen.** The card is three bands
  (`.song-head` / `.song-body` / `.song-foot`) and only the body scrolls; two
  columns on a wide screen. A tempo row the mode fixes is hidden
  (`.tempo-row.fixed`), not shown as padlocks.
- **Title screen: "Continue" leads, songs are a shelf.** A tile shows its own
  progress (`title-song-tiles.ts`: stars out of the reachable total, touched
  songs only — never "0 / n"). ✕ on an added song exists only in the shelf's
  edit mode (`#songEditToggle`). Free play and the journal sit under the shelf.
- Onboarding is a dismissible welcome card, never a blocking tutorial. Free play
  progress is deliberately **not** persisted.
- Journal and title screen show only positive, self-referenced numbers (weekly
  growth row only when improved; per-song bests only for touched songs).
- Milestone sound exists only on the result screen (no live-play effects).

### Timing judgement — `JudgeProfile` + `judgeTiming`

Background and the numbers:
[`docs/architecture/judgement.md`](docs/architecture/judgement.md). All of it
lives in [`practice-state.ts`](packages/core/src/state/practice-state.ts).

1. **Tiers carry quality only** (PERFECT / GREAT / GOOD, then MISS). Direction
   is not a tier.
2. **One call produces the tier AND the credit**: `judgeTiming(dt, profile)`.
   Never compute one without the other; credit is `TIER_SCORE[grade]`.
3. **Windows are symmetric.**
4. **Boundaries are whole 60 fps frames** (`JUDGE_FRAME_MS`).
5. **Windows are per input path × player-chosen strictness**
   (`resolveJudgeProfile(isExactInput, strictness)`); the result card reports
   both.

- Scoring, the auto-miss deadline and the drawn bands all read the **active**
  profile through the same `getJudgeProfile()` dep — never a captured constant.
- **Direction is reported as a distribution, never as a per-note indicator**
  (hit-error bar live, error distribution on the result). A discrete early /
  late readout is a patented form; stay away from it.
- Star thresholds follow the credit model (timing 85 for ★3, 55 for ★2); stored
  stars never decrease.
- A large, one-sided lean is flagged as a **setup issue**
  (`looksLikeSetupIssue`) and the card points at note speed, then audio offset,
  instead of coaching the player.

### Latency calibration

Background:
[`docs/architecture/latency-calibration.md`](docs/architecture/latency-calibration.md).

- **One offset** (`audioOffsetMs`); there is no separate video path.
- **Calibrate on the input the player actually plays.** The source is locked at
  `start()`; a wrong-input press gets a nudge, not silence.
- An inconsistent run is **rejected**, not stored (`MAX_TAP_MAD_MS`).
- The measurement is stamped with input and output route; a route change is
  detected and shown as stale.
- A reported **0 means "not measured"**. WebKit reports 0 for `outputLatency`;
  the native `getAudioLatency()` is preferred, and for Bluetooth the OS
  under-reports, so calibration has the last word.
- The ceiling is **400 ms** in all three places (`pickAudioOffsetMs`, the slider
  `max`, `OFFSET_MAX_MS`).

### Touch model — read this before touching gesture CSS

Background and the three ways the sliders broke:
[`docs/architecture/touch-model.md`](docs/architecture/touch-model.md).

- **`touch-action` has four tiers, decided by who owns the gesture**:
  `pan-x pan-y` on `html, body` → `pan-y` on each scroll container →
  `manipulation` on every tap-only control → `none` on every element whose
  gesture **we** implement in JS (`#canvas`, `.settings-slider`,
  `#calibrateBtn.is-tapping`).
- **Never put `touch-action: none` on an ancestor of a scroller.** Each scroller
  re-declares `touch-action: pan-y; overscroll-behavior: contain`.
- **Sliders**: `slider-control.ts` owns the gesture, the `<input type=range>`
  owns the value. The element box is `--tap-min` tall and the thumb must not
  overflow it.
- **The top-right corner stack is derived** from `--stack-row1..4`; no literal
  `top` in those four rules (`corner-stack.test.ts`).
- **44 CSS px is the tap-target floor**, enforced by the "Minimum touch targets"
  block in `styles/touch.css`, the last part `app.css` imports.
- **The practice top bar wraps, never clips.**
- Press feedback: `installTouchFeedback()` is one empty **passive** `touchstart`
  listener. Never add a non-passive document-level touch or gesture listener in
  the native build (it disables WebKit's fast tap). `setButtonBusy` for controls
  that await something slow.

### Rendering

Canvas-based with `requestAnimationFrame`. Layers drawn back-to-front:

1. Background fade (theme-colored)
2. Background stars (twinkling, count from `PERF_PROFILE.bgStarCount`)
3. Aurora bands (sinusoidal, appears above flow 40)
4. Ground flowers (appears above flow 55)
5. Center glow (radial gradient, energy-reactive)
6. Shimmer overlay (triggered by encouragement effects)
7. Frequency spectrum bars (64 bars, piano range)
8. Ripples (expanding circles at note positions)
9. Particles (circle, ring, star, note, flower types; cap from `PERF_PROFILE`)

### Score, lane and cursor

Background:
[`docs/architecture/score-and-lane.md`](docs/architecture/score-and-lane.md).

- **"Printed = playable".** One property decides whether a note is required:
  `print-object` — never the engraving size and never OSMD's `IsCueNote`.
  **Grace notes are the one exception**: displayed, never required (OSMD gives
  them the main note's timestamp). `score-timing.ts` excludes them too.
- **The sheet panel is OFF by default during practice** (`prefs.showScore`), so
  the lane is full height. The lane keys off the panel's `.visible` class.
- **OSMD's `followCursor` is OFF**; `osmd-cursor.ts` scrolls the panel itself
  with a safe band, hysteresis, cooldown and a reversal guard.
- **OSMD's native cursor is hidden**; our overlay is painted from the rendered
  SVG (x from the notes, y from the `.vf-stave` elements of the current system —
  never from noteheads). The overlay owns its own element.
- **Tab hidden → the practice clock freezes** and `Tone.Transport` pauses
  (`practice-visibility.ts`); on return the start time is rebased.
- **Multi-part scores**: the best keyboard-like part is the practice part, the
  others are backing (`song.backingNotes`). Backing notes never enter
  `practice.sectionNotes`, the lane, scoring or progress, and play in listen and
  rhythm modes only. Extraction sets `CursorIgnoreRepetitions = true` and
  detects tie ends via `Tie.Notes[last]`.
- **Repeat structure is merged across parts per marker kind** (`ending` /
  `repeat` / `jump`), and a donor part with a different measure count is
  refused.

### Key Configuration

All tunable parameters are created in
[`packages/web/src/shell/piano-config.ts`](packages/web/src/shell/piano-config.ts).
Key groups:

- Audio analysis: `FFT_SIZE`, `SMOOTHING`, `YIN_*`
- Onset detection: `SPECTRAL_FLUX_*`, `ONSET_*`, `FLATNESS_*`, `CREST_*`,
  `HARMONICITY_*`
- AGC: `AGC_*`
- Game balance: `FLOW_*`, `COMBO_*`, `SILENCE_*`
- Visual: `MAX_PARTICLES`, `STAGES`, `THEMES`, `ENCOURAGEMENT_TIERS`

`MAX_PARTICLES`, `SHADOW_BLUR_ENABLED`, `AMBIENT_PARTICLE_CHANCE`, and the
background star count are overridden at runtime by the detected `PERF_PROFILE`.

### Icons and emoji

Three rules (2026-12-06), enforced by `icon-rule.test.ts`:

1. **A control or a status mark is a line icon** from
   [`packages/web/src/ui/icons.ts`](packages/web/src/ui/icons.ts) — one
   registry, named by meaning (`sheet`, `tempo`, `delete`), drawn from Lucide
   (ISC), coloured by `currentColor`. Static markup uses
   `<span class="icon-slot" data-icon="name"></span>` (filled at boot by
   `hydrateIcons`); code uses `createIcon` / `setIconLabel` / `iconHtml`.
2. **A heading or a label carries no emoji** — not in `index.html`, not in
   `strings.ts`.
3. **Emoji stay only where the emoji is the content**: stamps, seals, avatars,
   celebration lines, the difficulty scale, the 👑 finale mark, the
   self-assessment faces. Each such place is listed in the test; a new one is
   added there on purpose.

Why: an emoji cannot take the text colour (so it cannot show on / off /
disabled), is drawn differently by every OS, and the same picture had ended up
meaning five things. **An icon slot is never the element `data-i18n` rewrites**
(the i18n pass sets `textContent` and would erase it): put the icon in a
sibling. In a test, read what a control shows with `iconsIn(el)`
(`tests/support/icons.ts`), not `textContent`.

### Wording (Japanese)

One voice (2026-12-06), for a general audience — learners of any age, not
children only. All player-facing text lives in
[`strings.ts`](packages/core/src/i18n/strings.ts).

- **Sentences to the player: polite です・ます**
  (「〜しましょう」「〜できます」). Never 「〜だよ」「〜してね」「〜しよう」.
- **Buttons, tabs, headings, labels: noun phrases or dictionary-form verbs**,
  noです・ます, no trailing 。 (「練習を始める」「戻る」「記録を保存」).
- **Standard kanji** as a mainstream app writes it (練習, 名前, 音量, 保存); no
  all-hiragana baby talk. Keep ください / できる / もう一度 / すべて in their
  usual forms.
- **One term per concept**: 「聴く」/ ガイド / リズム (modes), セクション (the
  generic noun AND the titles: セクション1 主題 — not 第N章, which reads as a
  movement), お手本, ループ練習, 接続, 削除, 測定, ずれ, 一時停止 / 続ける, 自己ベスト, タイミング (the
  measured axis — not テンポ, which is the speed setting).
- Judgement words stay English in every locale (see "Game Systems").
- The kid-safety banned-list still governs meaning: no time pressure, no
  streak-loss or "you got worse" copy, whatever the voice.

### Themes

4 color themes selectable via dots in the settings panel:

0. Purple/pink (default)
1. Cyan/green
2. Orange/red
3. White/lavender

### Debug Mode

Enable in the settings panel (⚙ → データ → デバッグ表示) to toggle a debug
overlay showing real-time values for all detection layers (flux, flatness,
crest, harmonicity, AGC gain, session state, pitch, RMS, etc.).

## User-added songs

Added 0.13: users can browse and import MusicXML scores (`.mxl` / `.musicxml`).
**Score library (2026-07-21): self-owned + bundled.** The former
`musetrainer/library` jsDelivr dependency was removed — it shipped no LICENSE
and mislabeled copyrighted works (e.g. de Senneville's 1978 "Mariage d'Amour" as
PD; see [`docs/LICENSES/README.md`](docs/LICENSES/README.md)). The in-app "Add a
song" catalog is now the app's OWN transcriptions of public-domain compositions,
generated by [`scripts/gen-library-scores.mjs`](scripts/gen-library-scores.mjs)
into `packages/web/public/assets/library/*.musicxml` + `manifest.json`, read by
[`packages/web/src/library/bundled-library.ts`](packages/web/src/library/bundled-library.ts).
Composition = PD worldwide; engraving = authored by us (or CC0) → clean in every
jurisdiction. By default the app fetches no external catalog at runtime (works
offline). `bundled-library.ts` has an **optional** `REMOTE_CATALOG` merge path
("download more free songs"), **`null`/disabled by default**, that may ONLY be
enabled by pinning a specific commit of a repo verified to be entirely CC0/PD
real MusicXML — never a mixed-license site (the musetrainer trap); enabling it
also requires updating `docs/PRIVACY.md`. Users can still paste a URL to import
their own score (their responsibility; kept on-device, and copied to their own
Drive only if they turned cloud sync on). See `docs/LIBRARY-CURATION.md` →
"Runtime remote catalog".

- IndexedDB-backed (`pianoViz_v1` / store `userSongs`).
- Auto-section detection: rehearsal marks → double bars → repeats → key changes
  → length-thirds fallback.
- Manual section editor for parents/teachers.
- Export/import as JSON.
- **A song's id comes from what it is, never from the device** (2026-12-05):
  bundled library score → `lib_<file stem>`; supplied score →
  `usr_<16 hex of sha256(xml)>`; a re-add after a deletion → `~2`, `~3` (deleted
  ids are retired). Ids used to be `usr_<time>_<random>`, so the same score on
  two devices was two songs and their progress could never join. Adding a score
  that is already here returns the existing song. Never mint a random id for a
  new code path; `canonicalizeIds` re-keys old records (and their progress) once
  at load, before tiles are registered.
- See the user-song modules in `packages/web/src/library/user-songs-*.ts`,
  `packages/web/src/shell/shell-user-library.ts`, and
  `packages/web/src/shell/shell-add-song.ts`.

## Cloud sync (2026-11-04, songs + autosave 2026-12-05)

Optional sync of progress, device-independent prefs and the songs the player
added, to the player's OWN cloud. We store nothing and hold no account, which is
what keeps "we collect nothing" true (the one server we run, the web sign-in
relay below, is stateless and never sees the data). Google Drive
(`drive.appdata` only) exists; iCloud is deliberately not written until the paid
Developer Program, because a free team cannot sign that entitlement and it could
not be tested.

- **No conflict UI, by construction.** `mergeProgress`
  ([`progress-merge.ts`](packages/core/src/state/progress-merge.ts)) is a join:
  commutative, associative, idempotent, property-tested. Keep it that way. Any
  new field in `PracticeProgress` needs a rule there. A lost write heals on the
  next sync, so the engine does not rely on conditional writes.
- **Deletion is final.** A song in `deletedSongs` is dropped unconditionally.
  "Keep it if played after the deletion" was tried and failed the associativity
  test. A JSON library import that reuses a deleted id gets a fresh id
  (`isSongIdRetired`).
- **Minutes are a per-device ledger**, not a value: `max` loses a shared day and
  adding double-counts on every sync. First sync treats what the cloud has as
  already counted, so a restored backup or reconnect cannot double-count.
- **`cloud-sync.ts` never applies during a section**, and rechecks after the
  network read because a section can start during it. Merge + apply is
  synchronous.
- **Prefs are an accept-list** (`SYNCED_PREF_KEYS`). Anything describing the
  device (audio offset, volumes, input source) stays out.
- **Tokens never enter the WebView on iOS**:
  [`GoogleDriveBridge.swift`](packages/plugins/capacitor-piano-midi/ios/Plugin/GoogleDriveBridge.swift)
  does sign-in and HTTP, and JS sees only status + body. It lives in the
  existing plugin to avoid another pod. Adding a Swift file needs `pod install`.
- **The web keeps its sign-in through a relay, or not at all.** A browser-only
  app cannot hold a Google refresh token (Google issues one only to a client
  with a secret), so the GIS token lasts an hour and every reload needs a tap.
  [`packages/auth-broker`](packages/auth-broker/README.md) is a stateless
  Cloudflare Worker that holds the client secret and lets the browser keep the
  refresh token as an encrypted, HttpOnly, partitioned cookie;
  [`cloud-broker-transport.ts`](packages/web/src/sync/cloud-broker-transport.ts)
  asks it for an access token whenever one is needed, so a reload signs in by
  itself. It is ON since 2026-12-06 (`GOOGLE_AUTH_BROKER_URL`; empty turns it
  off and falls back to the GIS token). Rules: the relay stores nothing and
  Drive traffic never passes through it; the client secret lives only in the
  Worker's secret store (never the repo, a build variable or a chat); the popup
  ends on the app's own `auth-return.html` and reports over a
  `BroadcastChannel`, never `window.opener` (a sign-in page that sets
  Cross-Origin-Opener-Policy cuts that link); an unreachable relay is an error,
  not "sign in again"; sign-out clears the cookie and does NOT revoke the grant
  (that would sign out the other devices). Enabling it changes the privacy
  policy: the relay must be named there.
- **Client IDs are in
  [`cloud-config.ts`](packages/web/src/sync/cloud-config.ts).** Use a Web
  application client in the iOS client's Cloud project so both can access the
  same app-data folder. See [`docs/GOOGLE-SYNC.md`](docs/GOOGLE-SYNC.md) for
  setup and checks. Empty hides the option. The OAuth app is In production
  (2026-12-06), so sign-in does not expire after 7 days; a grant made while it
  was in Testing still does, once, and shows as "sign in again".
- **Added songs sync as an index + content-addressed blobs**
  ([`library-sync.ts`](packages/web/src/sync/library-sync.ts), merge in
  [`song-library-merge.ts`](packages/core/src/state/song-library-merge.ts)).
  `piano-visualizer-library.json` holds id / title / composer / section marks /
  origin. A **bundled** score is never uploaded: the index names the file and
  each device takes it from its own bundle. A **supplied** score is uploaded
  once as `score-<sha256>.musicxml`, verified against its name on download. The
  index merge is a join too (later `updatedAt` wins, ties on content); deletion
  comes from the progress tombstones. These are separate files, so a build from
  before them keeps syncing progress untouched.
- **It is self-healing instead of ordered.** A blob the index names but the
  cloud lacks is re-uploaded by any device holding the content; a song a device
  cannot materialize yet stays in the index and is retried. Do not add a step
  that depends on which device synced first.
- **Autosave, no button.** ~3 s after a save (`SYNC_DEBOUNCE_MS`; it was 30 s,
  which is longer than people keep the app open after a section), on foreground
  / background / `online` / `pagehide`, and a 60 s poll while open. A poll is
  ONE listing request: file checksums are compared with the last cycle's and
  nothing is downloaded unless one changed. Local library changes reach the
  engine through `noteLibraryChanged()` (IndexedDB writes do not pass the JSON
  store's `onSaved`).
- **Signing in again is not a new connection.** `connect()` to the provider
  already in use keeps the baselines. It used to `forget()` them, so on the web
  (memory-only token → every reload re-signs-in) minutes practised while signed
  out lost their credit and the cloud's settings overwrote local changes.
- **`connect()` asks for a reload only when settings changed.** Progress and
  songs apply live; reloading for them threw away a web player's fresh token.
- **The title screen has a ☁️ chip, for connected players only**, in the
  top-right corner left of ⚙: the icon alone while synced / syncing, spelled out
  when it needs the player. On the web it is the one-tap "sign in again"
  (`prompt: ''`, so Google skips the chooser). It must stay a direct tap
  handler: the popup needs a user gesture.

## Native (Capacitor) plans

See [`docs/COMPLIANCE.md`](docs/COMPLIANCE.md) for the App Store / Play Store
submission checklist, and
[`packages/mobile/README.md`](packages/mobile/README.md) for the Capacitor
wrapper instructions.

The native MIDI plugin lives at
[`packages/plugins/capacitor-piano-midi/`](packages/plugins/capacitor-piano-midi/).

**Platform status (2026-07-20 — iOS-first release):**

- **iOS: shipped-quality.** The Capacitor app under `packages/mobile/ios/` is
  generated, builds, and was **hardware-verified on a physical iPad Pro 12.9"
  (3rd gen) / iPadOS 26.5.2**: mic detection, BLE-MIDI (Roland GO:PIANO88 via
  the OS pairing sheet `CABTMIDICentralViewController`), and the splash screen
  all work. Native MIDI reaches the shell through the Web-MIDI polyfill
  (`packages/web/src/midi/native-midi-polyfill.ts`), not the
  `packages/mobile/src` adapters (those were removed — the shipped bundle is
  `packages/web`'s Vite build).
- **Android: NOT generated yet.** `packages/mobile/android/` does not exist
  (`cap add android` has not been run), so `pnpm cap:android` will fail until it
  is. The plugin's Kotlin side (`android.media.midi` + `BluetoothLeScanner`) is
  implemented but has no host app, and **native BLE-MIDI is not wired to JS on
  Android** (`native-midi-polyfill.ts` only wires `showBleMidiPairing` for iOS;
  Android would need scanBle/connectBle + a device-picker UI). Treat Android as
  a future milestone, not a shippable target.
- **UIScene life cycle is mandatory (2026-11-05).** An app built with the iOS 27
  SDK and no `UIApplicationSceneManifest` is killed at launch on iOS 27
  ("UIScene life cycle is required"), yet it builds cleanly and still runs on
  iOS 26, so only opening it on iOS 27 shows the failure.
  [`SceneDelegate.swift`](packages/mobile/ios/App/App/SceneDelegate.swift) +
  `Info.plist` fix it, pinned by `native-scene-lifecycle.test.ts`. A "builds on
  Xcode N" claim is not proof: launch it on that SDK's newest runtime too.
- **No background audio.** This is a foreground-only practice app;
  `UIBackgroundModes` was intentionally removed from `Info.plist` (it was
  declared but never backed by an `AVAudioSession` setup). If lock-screen /
  background continuation is ever needed, add both the plist key AND a real
  `AVAudioSession` category — don't re-add the declaration alone (App Store
  review flags a declared-but-unimplemented background mode).
