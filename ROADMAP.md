# Roadmap

Orientation only. What the code does and the rules for changing it are in
[`CLAUDE.md`](CLAUDE.md); finished work is in the git history.

Last updated: **2026-12-05**.

## Where things stand

- **Web (PWA)** — live on GitHub Pages, deployed on every push to `main`.
- **iOS (Capacitor)** — the primary target. Builds and runs on a real iPad
  (microphone, USB and Bluetooth MIDI, Google Drive sync). Installed with
  `pnpm deploy:ios` under a free personal team.
- **Android** — not generated. The plugin's Kotlin side exists, but there is no
  host app and no JS wiring for Bluetooth pairing.

## Next: App Store release (needs the owner)

Checklist and paste-ready text: [`docs/COMPLIANCE.md`](docs/COMPLIANCE.md),
[`docs/SUBMISSION.md`](docs/SUBMISSION.md),
[`docs/STORE-LISTING.md`](docs/STORE-LISTING.md).

- [ ] Apple Developer Program enrolment (also unlocks TestFlight and a one-year
      signing profile)
- [ ] Publish the Google OAuth app (it is in Testing: sign-in expires after 7
      days and only listed test users can connect)
- [ ] iCloud as a second sync provider (cannot be signed or tested on a free
      team)
- [ ] Store screenshots, age rating, privacy label ("Data Not Collected")
- [ ] Submit

## Later

- Android: `cap add android`, a Bluetooth device picker, hardware tests.
- `DomBag` with real element types, so every `createXxx({ dom })` call site is
  type-checked and the remaining `} as any)` casts can go (CLAUDE.md "DOM
  wiring" — known gap).
- Grace notes as timed, scored notes (today they are displayed, not required).
- Sampled piano for the listen / ghost sound (needs self-hosted audio assets and
  listening tests on a device).
- Record a performance and share it through the OS share sheet — design note in
  [`docs/FEATURE-RECORDING.md`](docs/FEATURE-RECORDING.md).
- Journal: detailed assertions for the repertoire, stamp and calendar renders.
- Accessibility pass (screen reader, larger text).

## Decided against

See the banned-list in `CLAUDE.md`. Also: no accounts or server of our own, no
direct posting to social networks, no game sound effects during play, no saved
free-play scores.
