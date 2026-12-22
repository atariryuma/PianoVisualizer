# Google sync: iOS and GitHub Pages

Both platforms use `drive.appdata`, `appDataFolder`, and the same file,
`piano-visualizer-sync.json`. Keep their OAuth clients in the **same Google
Cloud project**. A different project has a separate app-data space even for the
same Google account. The iOS client ID stays unchanged in `cloud-config.ts`.

## Google Cloud setup

1. Open
   [Google Auth Platform / Clients](https://console.cloud.google.com/auth/clients).
   Select the existing project containing iOS client
   `163258338551-1ovvhhidc7d0i7h7heecr1c9q43m9e0k.apps.googleusercontent.com`.
   Its project number is `163258338551`; confirm the actual project in the
   console rather than creating another project.
2. In APIs & Services / Enabled APIs, confirm **Google Drive API** is enabled.
3. In Google Auth Platform / Clients, create **Web application**, for example
   `PianoVisualizer GitHub Pages`.
4. Add this **Authorized JavaScript origin**: `https://atariryuma.github.io`.
   Origins have no path or trailing slash; do not enter `/PianoVisualizer/`
   here. For local interactive tests also add `http://localhost` and
   `http://localhost:8443`.
5. Add the sign-in relay's `/callback` address as the only **Authorized redirect
   URI** (see "Staying signed in on the web" below; the exact address is in the
   [relay's README](../packages/auth-broker/README.md)). Without it the web
   sign-in fails. Only when `GOOGLE_AUTH_BROKER_URL` is empty, and the web uses
   the GIS popup token model, can this list be empty.
6. Check the existing Branding, Audience, and Data Access settings. Keep the iOS
   consent configuration; the only requested scope is
   `https://www.googleapis.com/auth/drive.appdata`. The audience is External /
   **In production** since 2026-12-06 (Audience → Publish app; it needs the home
   page and privacy policy links filled in under Branding first). In Testing,
   only listed test users can sign in and their grants expire after seven days.
   Publishing the OAuth app is a separate console step from deploying the
   website.
7. Copy the Web **client ID** (`163258338551-….apps.googleusercontent.com`). A
   Web client secret may also be generated: **do not copy it into source,
   Actions variables, the website, or chat**. The browser does not use it; its
   only place is the relay's own secret store.

Google references:
[GIS setup](https://developers.google.com/identity/oauth2/web/guides/get-google-api-clientid),
[token model](https://developers.google.com/identity/oauth2/web/guides/use-token-model),
[Drive app data](https://developers.google.com/workspace/drive/api/guides/appdata).

## Build and publication

The public client IDs are configured in `packages/web/src/sync/cloud-config.ts`:

- iOS:
  `163258338551-1ovvhhidc7d0i7h7heecr1c9q43m9e0k.apps.googleusercontent.com`
- Web:
  `163258338551-c3hoa9ijs942svne1lu6trs5q2n9mc26.apps.googleusercontent.com`

No GitHub secret or Actions variable is needed. Build and validate with:

```sh
corepack pnpm verify
```

After review and approval, merge the implementation into `main`; the existing
Web workflow on that push builds and deploys Pages. Confirm the Deploy to GitHub
Pages job succeeds and reload the site to get the updated service worker and
bundle. No iOS rebuild is required for this Web ID. `workflow_dispatch`
currently only builds; it does not deploy.

## Verification with a real account

1. Back up local practice data using the existing export before a live test. Use
   a test Google account with both clients authorized.
2. Open `https://atariryuma.github.io/PianoVisualizer/` in desktop Chrome. In
   settings, press Connect Google Drive and select the **same account** as iOS.
   Before connection, no Google script or Drive request should occur.
3. Verify iOS practice records and synced preferences appear on Web. If the
   cloud values change local language/theme, the app reloads intentionally.
4. Practice on Web, finish the section, and press Sync now. On iOS, sync and
   check the records. Change a synced setting on iOS and check it on Web too.
   Device input, volume, and audio latency must stay device-specific.
5. Reload Web: it should sync again without a tap, through the relay. (A browser
   that refuses partitioned third-party cookies, or a build without the relay,
   asks to sign in again.) Check that records/minutes are not duplicated.
6. Verify cancellation and denied Drive permission show a connection failure
   without replacing data. Browser popup blockers may need to allow this site.

Merge rules, deletion tombstones, per-device minutes ledger, validation of
newer/corrupt documents, and deferral during practice are shared by both
platforms and must not be bypassed.

## Staying signed in on the web: the sign-in relay (2026-12-06)

The iOS app stays signed in because its refresh token is in the Keychain. A
browser-only app cannot get a refresh token at all: Google issues one only to a
client that can keep a secret. That is why the web needed a tap on the ☁️ chip
after every reload.

[`packages/auth-broker`](../packages/auth-broker/README.md) removes the tap. It
is a stateless Cloudflare Worker that holds the Web client's secret, runs the
authorization-code exchange, and gives the browser an encrypted, HttpOnly cookie
to keep. On the next visit the app asks the relay for an access token and syncs
without any player action.

- **On since 2026-12-06.** `GOOGLE_AUTH_BROKER_URL` in `cloud-config.ts` names
  the deployed Worker. Emptying it turns the relay off, and the web then uses
  the GIS token model as before.
- **What passes through it**: the token exchange with Google, nothing else.
  Drive requests go straight from the browser to Google. The relay has no
  database and writes no logs.
- **Where it can fall short**: a browser that refuses partitioned third-party
  cookies does not keep the sign-in, and behaves as before (one tap per reload).
- **Turning it on** is three steps for the account owner (deploy the Worker and
  type its two secrets, add the Worker's `/callback` as an Authorized redirect
  URI on the Web client, set the URL here) plus the privacy policy. The exact
  commands are in the package README.
- **Each browser signs in once more** after the switch: the old one-hour token
  cannot be turned into a relay sign-in.

## Added songs (2026-12-05)

Songs the player added sync too. Files in the app-data folder:

| file                            | holds                                              |
| ------------------------------- | -------------------------------------------------- |
| `piano-visualizer-sync.json`    | progress, minutes ledger, synced prefs             |
| `piano-visualizer-library.json` | the song index: id, title, composer, section marks |
| `score-<sha256>.musicxml`       | one score the player supplied (never rewritten)    |

- **Identity comes from content, not from the device.** A bundled library score
  is `lib_<file stem>`; a supplied score is `usr_<16 hex of sha256(xml)>`. The
  same score added on two devices is one song, so its progress joins. Records
  from the old per-device `usr_<time>_<random>` scheme are re-keyed once at
  start-up, with their progress (`user-songs-store.ts` `canonicalizeIds`).
- **A bundled score is not uploaded.** The index names the file and each device
  takes it from its own bundle. Only supplied scores are uploaded, once.
- **To verify with two devices**: add a library song on iOS, wait a few seconds,
  bring the web app to the foreground (or wait up to a minute) and the tile is
  there; clear a section on one and the stars appear on the other. Then add a
  `.musicxml` file of your own on one device and check it opens on the other.
- An old build ignores the two new files and keeps syncing progress. It does not
  show songs added elsewhere until it is updated.

## When it syncs

Automatically: ~3 s after a save (a finished section, a setting, a song
added/renamed/deleted), on foreground/background, when the network returns, and
on a 60 s poll while open. The poll is one listing request and downloads nothing
unless a file's checksum changed. "Sync now" still exists but is never needed.

The web keeps its token in memory, so a reload needs one tap: the ☁️ chip on the
title screen (shown only when connected) turns into "tap to sign in". For a
returning player Google skips the account chooser.

Disconnect retains the cloud file. Revoking Google authorization can require
other clients in the same project to sign in again. Delete cloud copy affects
the shared file: avoid it during verification of existing data.
