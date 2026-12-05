# @piano/mobile

Capacitor 6 wrapper. It contains **no app code**: the build compiles
`packages/web` in `--mode mobile` (no service worker, remote logging compiled
out) into `./dist`, then `cap sync` copies it into the native project.

- `capacitor.config.ts` — app id, https scheme (required for the microphone),
  splash screen
- `ios/` — the generated Xcode project, checked in
- `assets/` — icon and splash sources for `pnpm assets:generate`
- Android is not generated yet.

Native MIDI and the Google Drive bridge come from
[`../plugins/capacitor-piano-midi`](../plugins/capacitor-piano-midi/).

## Commands (run from the repo root)

```bash
pnpm deploy:ios                 # build, sign, install, launch on the connected device
pnpm deploy:ios --device <udid> # several devices paired
pnpm deploy:ios --sim           # simulator
pnpm build:mobile               # build + cap sync only
pnpm cap:open:ios               # open Xcode
```

Always build from the root: the plugin's `dist/` is untracked and turbo builds
it first. Setup, signing and first-device checks are in
[`docs/IOS-BUILD.md`](../../docs/IOS-BUILD.md); store submission in
[`docs/COMPLIANCE.md`](../../docs/COMPLIANCE.md).

## Native declarations

`ios/App/App/Info.plist` declares the microphone and Bluetooth usage strings and
the UIScene manifest (required on iOS 27). It deliberately has **no**
`UIBackgroundModes`: this is a foreground-only app.
