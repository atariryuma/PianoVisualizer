# AGENTS.md

For any AI coding agent (Claude Code, Codex, Cursor, …) working in this repo.

**The rules and the architecture are in [`CLAUDE.md`](CLAUDE.md). Read it
first.** It is the single source of truth; this file only adds how to work here,
and must not repeat it. Longer background lives in
[`docs/architecture/`](docs/architecture/), and step-by-step playbooks in
[`.claude/skills/`](.claude/skills/) (`dev-workflow`, `before-pr`,
`add-song-to-library`, `audit-compliance`, `performance-tune`).

## Working agreement

1. **Done means `pnpm verify` is green** (lint + typecheck + tests + web build).
   "Implemented" is not "done".
2. **iOS is the primary target.** A merge to `main` only redeploys the web build
   (GitHub Pages). The iPad changes only after `pnpm deploy:ios`. Say in your
   report whether a user-visible change needs that.
3. **Pure logic goes in `packages/core` with a test; browser code goes in
   `packages/web/src`.** `@piano/core` stays DOM-free.
4. **Conventional Commits** (`type(scope): subject`); the husky hook rejects
   anything else. Never edit `pnpm-lock.yaml` by hand and never commit with
   `--no-verify`.
5. **Branch off `main`, open a draft PR with the template.** Do not merge, mark
   ready for review, force-push, tag, or bump versions without being asked.
6. **Never** touch certificates, secrets or store credentials, submit a store
   build, or add analytics, ads, in-app purchases or a third-party SDK.

## When you change X, also change Y

| Change                           | Also update                                                             |
| -------------------------------- | ----------------------------------------------------------------------- |
| A control in `index.html`        | all five places in CLAUDE.md "DOM wiring"                               |
| A UI string                      | `en`, `jp` and `de` in `packages/core/src/i18n/strings.ts`              |
| A field in saved progress        | a merge rule in `packages/core/src/state/progress-merge.ts`             |
| A pref                           | the prefs accept-list; decide whether it belongs in `SYNCED_PREF_KEYS`  |
| A network endpoint or permission | `docs/PRIVACY.md`, `packages/web/public/privacy.html`, `Info.plist`     |
| A bundled score                  | `scripts/gen-library-scores.mjs`, `docs/LICENSES/README.md`             |
| A `state.X` field                | declare it in the initial state object (an absent number becomes `NaN`) |
| A Swift file in the plugin       | `pod install` (via `pnpm deploy:ios`)                                   |
| A rule future work must follow   | `CLAUDE.md`, briefly; the story behind it goes in `docs/architecture/`  |

## Looks wrong, is intentional

- `SHADOW_BLUR_ENABLED`, `MAX_PARTICLES` and friends are rewritten at boot from
  the detected performance tier (`packages/core/src/render/perf-tier.ts`). The
  literals in `piano-config.ts` are only defaults.
- `MAX_PARTICLES_3D` and `CONFIG.MAX_PARTICLES` are different caps on purpose.
- `practice.audioOffsetMs` and `prefs.audioOffsetMs` are two tiers: the saved
  value overrides auto-detection.
- `remoteLog` posts to `/log` only on a LAN dev server and is compiled out of
  the native build. Do not enable it more widely.
- `REMOTE_CATALOG` in `bundled-library.ts` is `null` on purpose.
- Judgement words (PERFECT / GREAT / GOOD / MISS) are not translated.
- Blocks marked `@WMB-WORKAROUND` serve the third-party "Web MIDI Browser" app
  on iPad; they are scoped to Apple mobile and are not dead code.
