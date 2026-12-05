# @piano/web

The app itself: a Vite PWA for desktop browsers and Android Chrome, and the same
bundle that `@piano/mobile` wraps for iOS (where MIDI comes from the native
CoreMIDI plugin). In iPad Safari, without the native app, it is microphone-only.

## Status

**Production entry.** The app boots from `src/main.ts` into
`src/shell/shell-bootstrap.ts`, which wires typed shell modules.

## Build

```bash
pnpm --filter @piano/web dev          # vite dev server, port 8443
pnpm --filter @piano/web build        # → packages/web/dist/
pnpm --filter @piano/web preview
```

The iOS app does not use this `dist/`: `pnpm build:mobile` compiles the same
sources in `--mode mobile` into `packages/mobile/dist`.

## Runtime shape

- `src/main.ts` imports Tone and `@piano/core`, keeps them on `globalThis` for
  console diagnostics, clears stale pre-Vite caches, and calls
  `ShellBootstrap.boot()`. OSMD and JSZip load on first use
  (`src/shell/vendor-lazy.ts`).
- `src/shell/shell-bootstrap.ts` is the only high-level composition point. It
  creates shared state, DOM bags, modal routing, shell factories, dev-mode
  hooks, and the start buttons.
- The rest of `src/` is one folder per area (`audio/`, `midi/`, `game/`,
  `practice/`, `score/`, `library/`, `sync/`, `render/`, `ui/`, `dev/`), and
  `tests/` mirrors it. The folder rules are in the root `CLAUDE.md`.
- `src/app.css` is the import list for the stylesheet's parts in `src/styles/`
  (Vite inlines them into one file). `public/manifest.json`, `public/icon.svg`,
  and `public/assets/*` are copied as static assets.

## SW behavior

- Web build: vite-plugin-pwa registers a service worker with autoUpdate that
  precaches the app and scores
- Mobile build (`vite build --mode mobile`): SW completely stripped (Capacitor
  WebView + SW lifecycle = bad combo per vite-pwa FAQ)
