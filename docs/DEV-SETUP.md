# Development setup

> Certificates, the HTTPS dev server and iPad trust. Commands are summarised in
> [`CLAUDE.md`](../CLAUDE.md).

## Running the application

The app requires HTTPS for microphone access (especially on iPad/Safari) and for
Service Worker registration. Cert generation is delegated to
[mkcert](https://github.com/FiloSottile/mkcert) so Chrome accepts the cert for
SW registration over both `localhost` and the LAN IP — the previous
self-signed-leaf-with-`CA:TRUE` approach passed page navigation but failed
Chrome's stricter SW SSL validator
(`Failed to register a ServiceWorker ... An SSL certificate error occurred when fetching the script`).

The HTTPS dev server reads `cert.pfx` (password `piano123` or
`$PIANO_CERT_PASS`), serves `packages/web/dist/` on port 8443, writes to
`server.log`, and blocks cert.pfx, the gen_cert scripts and server.log from the
file tree:

- `https_server.mjs` — Node.js / cross-platform. `pnpm serve` uses this. (The
  PowerShell twin `https_server.ps1` was removed on 2026-12-05; Node covers
  Windows.)

## Setup (one-time per dev machine)

#### Windows

1. `scoop install mkcert` (or `choco install mkcert`, or download `mkcert.exe`
   from [releases](https://github.com/FiloSottile/mkcert/releases) and put it on
   PATH).
2. `powershell -File gen_cert.ps1` — auto-detects LAN IP, runs `mkcert -install`
   (idempotent), outputs `cert.pfx` + `rootCA.cer`.
3. `pnpm serve` — runs `pnpm build:web` then `node https_server.mjs`.

#### Mac / Linux

1. `brew install mkcert nss` (the `nss` package covers Firefox / NSS trust
   stores). On Linux: `brew install mkcert` + `sudo apt install libnss3-tools`.
2. `./gen_cert.sh` — mirrors `gen_cert.ps1` (mkcert root install, LAN-IP
   auto-detect, leaf cert + `rootCA.cer` export). Set `PIANO_CERT_PASS` to
   override the default `piano123`.
3. `pnpm serve` — same as Windows.

Both flows produce `cert.pfx` (server leaf, gitignored) and `rootCA.cer` (mkcert
root CA in DER, for iPad / Android trust install). Re-run the cert generator any
time the LAN IP changes; the root stays the same so devices that already trust
`rootCA.cer` keep working.

Access at `https://localhost:8443/` (same machine — just works) or
`https://<host-ip>:8443/` (LAN — also works because mkcert's root is in the OS
trust store).

## iPad / strict-cert browser (Web MIDI Browser etc.) setup

This is a **one-time setup per iPad**. Once the mkcert root CA is installed,
every `cert.pfx` regeneration (LAN IP change, expiry, etc.) is picked up
automatically — no per-cert reinstall.

1. iPad Safari → `https://<host-ip>:8443/rootCA.cer` → tap through the cert
   warning once → tap **"Download Profile"** → **OK**.
2. **Settings → General → VPN & Device Management** → tap the downloaded
   _mkcert_ profile → tap **Install**.
3. **Settings → General → About → Certificate Trust Settings** → enable **mkcert
   development CA** as a trusted root.
4. Re-open `https://<host-ip>:8443/` in Web MIDI Browser — no more cert error.

For local development, any HTTPS-capable static server works once
`packages/web/dist/` is built.

## Agent / VSCode environment

- **Node + pnpm**: pinned via `.nvmrc` (Node 22.23.4) and
  `package.json#packageManager` (pnpm 9.12.3). `nvm use && corepack enable` on a
  fresh machine.
- **VSCode**: `.vscode/extensions.json` recommends ESLint, Prettier, Vitest
  Explorer, EditorConfig, and Claude Code. VSCode prompts on first open;
  `.vscode/settings.json` is gitignored so personal preferences stay local.
- **Claude Code permissions**: the project-shared baseline is
  `.claude/settings.json` (pnpm / node / git wildcards — safe). Per-machine
  permissions live in `.claude/settings.local.json` which is **gitignored**;
  Claude Code adds entries to it interactively on first use of a new tool.
  Skills live in `.claude/skills/` (markdown, cross-platform).
