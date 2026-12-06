---
name: audit-compliance
description:
  Run the App Store / Play Store / COPPA / Kids compliance scan on the current
  branch. Use before opening a release PR or when paranoid about a recent
  change.
---

# audit-compliance

Read-only: it produces a report, not code changes. The standard it checks
against is [`docs/COMPLIANCE.md`](../../../docs/COMPLIANCE.md) and
[`docs/PRIVACY.md`](../../../docs/PRIVACY.md). Release target: iOS, App Store 4+
/ Education (not the Kids category).

## 1. Network surface

```bash
git grep -nE "fetch\(|XMLHttpRequest|sendBeacon|WebSocket\(|new EventSource" -- 'packages/*/src' 'packages/plugins/*/src' 'packages/plugins/*/ios'
```

Every match must be one of the documented cases, and nothing else:

- same-origin bundled assets (scores, library manifest);
- a score URL the user typed in themselves (Add a song → URL);
- Google sign-in and Drive, **only after the player connects cloud sync**
  (`cloud-provider-google.ts`, `GoogleDriveBridge.swift`);
- the web sign-in relay, **only for a player who connected cloud sync**
  (`cloud-broker-transport.ts` → `GOOGLE_AUTH_BROKER_URL`): token exchange only,
  never Drive data. The relay's own outbound calls go to Google's token endpoint
  and nowhere else (`packages/auth-broker/src/index.ts`);
- the LAN-only `remoteLog` POST, hard-disabled in the native build
  (`__REMOTE_LOG_DISABLED__`).

`REMOTE_CATALOG` in `bundled-library.ts` must still be `null` unless
`docs/PRIVACY.md` says otherwise. Each real endpoint must appear in the Network
section of `docs/PRIVACY.md` and of `packages/web/public/privacy.html`
(`privacy-policy.test.ts` keeps those two in step).

## 2. Third-party code

```bash
git grep -n '"dependencies"' -A 20 -- 'package.json' 'packages/*/package.json' 'packages/plugins/*/package.json'
```

No analytics, ads, crash uploaders or social SDKs. The Google sign-in bridge is
our own Swift, not Google's SDK.

## 3. External links

```bash
git grep -nE "window\.open|target=\"_blank\"|<a [^>]*href=\"https?:" -- 'packages/web/index.html' 'packages/web/src'
```

Each one needs a reason to exist and must not lead a child out of the app
unprompted.

## 4. Permissions

`packages/mobile/ios/App/App/Info.plist` declares exactly what the app uses:
microphone and Bluetooth, each with a plain-language reason. There must be
**no** `UIBackgroundModes` (declared-but-unimplemented background audio is a
review flag). No geolocation, contacts, notifications or tracking APIs anywhere:

```bash
git grep -nE "geolocation|Notification\.requestPermission|navigator\.contacts|AppTrackingTransparency" -- packages
```

## 5. Score licenses

`pnpm --filter @piano/web exec vitest run tests/library/bundled-library.test.ts`
passes, and every bundled file has a row in `docs/LICENSES/README.md`.

## 6. Banned-list

Skim recent UI changes against CLAUDE.md "Gamification: banned-list".

## 7. Report

Summarise in the conversation (or the PR): endpoints found and whether each is
documented, dependencies, permissions, license test result, and a clear "safe to
submit" or "blocked by …". Do not commit a report file.
