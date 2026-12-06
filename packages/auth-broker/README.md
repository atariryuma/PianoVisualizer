# @piano/auth-broker

The web app's sign-in relay: a stateless Cloudflare Worker that lets a browser
keep its Google Drive sync sign-in across reloads.

## Why it exists

A browser-only app cannot hold a Google refresh token. Google issues one only to
a client that can keep a secret, so the web app's sign-in lasted an hour and
every reload needed a tap. The native iOS app never had this problem (its
refresh token lives in the Keychain).

The relay holds the Web client's secret, does the standard authorization-code
exchange (with PKCE), and lets the browser keep the refresh token as an
**encrypted, HttpOnly cookie** that page scripts cannot read.

## What it is not

It is not a data store. No database, no KV, no logging of its own
(`observability` is off). Practice records and scores still travel straight
between the browser and the player's own Google Drive. The only thing that
passes through the relay is the token exchange with Google.

## Routes

| route                 | caller        | does                                                         |
| --------------------- | ------------- | ------------------------------------------------------------ |
| `GET /login?return=…` | sign-in popup | redirects to Google's consent screen                         |
| `GET /callback`       | Google        | exchanges the code; sends the popup to the app's return page |
| `POST /session`       | the app       | turns the 2-minute handoff into the cookie + an access token |
| `POST /token`         | the app       | cookie → a fresh access token                                |
| `POST /signout`       | the app       | clears the cookie                                            |

The reasons behind the shape (why the cookie is set by `/session`, why the popup
ends on the app's own page instead of using `window.opener`) are at the top of
[`src/index.ts`](src/index.ts).

Guards: `/login` accepts only a return page on the allow-list; the three `POST`
routes accept only an allow-listed `Origin` and require the `X-Piano-Visualizer`
header (which a cross-site form cannot send); every value handed to the browser
is sealed with AES-GCM and bound to its purpose.

Browsers that refuse a partitioned third-party cookie simply do not keep the
sign-in: the app then behaves as it did before the relay (one tap per reload).

## Deploy

One-time setup, by the owner of the Cloudflare account and the Google Cloud
project. **The two secrets are typed by a person into `wrangler`'s prompt. They
never go into the repository, a build variable, a chat or an AI session.**

```bash
cd packages/auth-broker
npx wrangler login
npx wrangler deploy            # prints https://piano-visualizer-auth.<you>.workers.dev

# 1. The Web client's secret: Google Cloud console → Google Auth Platform →
#    Clients → the Web client → Client secret. Paste it at the prompt.
npx wrangler secret put GOOGLE_CLIENT_SECRET

# 2. A fresh random key for sealing the cookie. Generated and stored without
#    being shown:
openssl rand -base64 32 | tr '+/' '-_' | tr -d '=' | npx wrangler secret put COOKIE_KEY
```

Then:

1. Google Cloud console → the Web client → **Authorized redirect URIs** → add
   `https://piano-visualizer-auth.<you>.workers.dev/callback`.
2. `wrangler.jsonc` → `ALLOWED_RETURN_URLS` must list the app's
   `auth-return.html` (the GitHub Pages one is there already).
3. Set `GOOGLE_AUTH_BROKER_URL` in
   [`packages/web/src/sync/cloud-config.ts`](../web/src/sync/cloud-config.ts) to
   the Worker's URL, and name the relay in `docs/PRIVACY.md` and
   `packages/web/public/privacy.html`.

Changing `COOKIE_KEY` signs every browser out (they sign in again once).
Rotating the client secret needs `wrangler secret put GOOGLE_CLIENT_SECRET`
again.

## Test

```bash
pnpm --filter @piano/auth-broker test
```

The tests call the request handler directly with a fake Google; nothing is
deployed and no network is used.
