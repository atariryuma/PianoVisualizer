<!-- Thank you for the PR! Please fill out the relevant sections. -->

## Summary

<!-- 1-3 bullet points: what changed and why. -->

## Scope

- [ ] `packages/core`
- [ ] `packages/web`
- [ ] `packages/mobile`
- [ ] `packages/plugins/capacitor-piano-midi`
- [ ] Docs / CI / infra only

## Compliance check (App Store / Play Store / Kids)

- [ ] No new external links exposed without parental gate (1.3 / 5.1.4)
- [ ] No analytics / tracking added (5.1.4)
- [ ] No new network endpoint (or `docs/PRIVACY.md` + `privacy.html` updated)
- [ ] If new permission introduced: documented in PRIVACY.md + native manifests
- [ ] If new music score bundled: PD evidence added to `docs/LICENSES/`
- [ ] N/A — pure refactor / docs / infra

## Test plan

- [ ] `pnpm verify` passes locally (lint + typecheck + test + web build)
- [ ] Web: opened in desktop Chrome and the change works
- [ ] iOS: `pnpm deploy:ios` and checked on the device (needed for a
      user-visible change to reach the iPad)
- [ ] Tested with USB MIDI keyboard
- [ ] Tested with BLE-MIDI keyboard
- [ ] N/A

## AI agent note

<!-- If this PR was authored or edited by an AI agent, mention which one and which
     skill / playbook was followed. e.g. "Claude via .claude/skills/before-pr" -->

## Screenshots / video

<!-- If user-visible, drop a clip. -->

## Risks

<!-- Anything that might break in production but isn't covered by tests. -->
