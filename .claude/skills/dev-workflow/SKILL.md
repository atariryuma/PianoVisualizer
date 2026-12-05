---
name: dev-workflow
description:
  Common commands and dev loops for Piano Visualizer. Reach for this when an
  agent needs to run, test, or build something and isn't sure which command
  applies.
---

# dev-workflow

Run everything from the repo root. Node and pnpm are pinned (`.nvmrc`,
`package.json#packageManager`): `nvm use && corepack enable` on a fresh machine.

## The one gate

```bash
pnpm verify        # lint + typecheck + all tests + web build. "Done" means this is green.
```

## Everyday commands

```bash
pnpm install
pnpm --filter @piano/web dev                  # Vite dev server with HMR (port 8443)
pnpm serve                                    # build:web + HTTPS static server (needs cert.pfx)
pnpm lint          /  pnpm lint:fix           # eslint + prettier
pnpm typecheck
pnpm test                                     # every package
pnpm --filter @piano/core test                # engine only
pnpm --filter @piano/web exec vitest run tests/<name>.test.ts   # one file
pnpm build:web                                # → packages/web/dist/
pnpm --filter @piano/web bench                # headless frame-time benchmark
```

## iOS (the primary target)

```bash
pnpm deploy:ios                 # build, sign, install and launch on the connected device
pnpm deploy:ios --device <udid> # when several devices are paired
pnpm deploy:ios --sim           # simulator
pnpm cap:open:ios               # just open the Xcode project
```

`pnpm verify` ends at `packages/web/dist`; the device runs
`packages/mobile/dist`. Merging to `main` only updates the web (GitHub Pages)
build — the iPad does not change until `pnpm deploy:ios` runs. Say so when
reporting a user-visible change.

Android is not generated yet (`pnpm cap:android` fails until `cap add android`).

## Where things are

| Need                        | Place                                                       |
| --------------------------- | ----------------------------------------------------------- |
| Rules and architecture      | `CLAUDE.md`, then `docs/architecture/`                      |
| Pure logic (no DOM)         | `packages/core/src/` + `packages/core/tests/`               |
| Browser shell               | `packages/web/src/` + `packages/web/tests/`                 |
| Composition point           | `packages/web/src/shell/shell-bootstrap.ts`                 |
| Tunables                    | `packages/web/src/shell/piano-config.ts`                    |
| UI strings (en / jp / de)   | `packages/core/src/i18n/strings.ts`                         |
| Bundled score library       | `scripts/gen-library-scores.mjs` → `public/assets/library/` |
| Native MIDI + Google bridge | `packages/plugins/capacitor-piano-midi/`                    |

## Troubleshooting

| Symptom                                              | Cause / fix                                                             |
| ---------------------------------------------------- | ----------------------------------------------------------------------- |
| `Certificate file not found` on `pnpm serve`         | run `./gen_cert.sh` (Windows: `powershell -File gen_cert.ps1`)          |
| `build:mobile` cannot resolve `capacitor-piano-midi` | its `dist/` is untracked; build from the root so turbo builds it first  |
| iPad shows old behaviour after a fix                 | only the web build changed; run `pnpm deploy:ios`                       |
| "No profiles for com.pianovisualizer.app"            | the free-team profile expired (7 days); `pnpm deploy:ios` re-creates it |
| "developer disk image could not be mounted"          | the iPad is locked; unlock it and keep the screen on                    |
| Web page shows old UI after a deploy                 | old service worker; reload twice or unregister it                       |
