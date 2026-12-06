// Sign-in relay for the web app's Google Drive sync.
//
// Why this exists: a browser-only app cannot hold a Google refresh token.
// Google gives one only to a client that can keep a secret, so the web app's
// sign-in lasted an hour and every reload needed a tap. This Worker holds the
// client secret, does the standard authorization-code exchange, and lets the
// browser keep the refresh token as an encrypted, HttpOnly cookie that page
// scripts cannot read.
//
// What it is NOT: a data store. It has no database, no KV, no logs of its own.
// Practice records and scores still travel straight between the browser and the
// player's own Google Drive; they never pass through here. The only thing that
// passes through is the token exchange with Google.
//
// Flow:
//   GET  /login?return=…   popup → Google's consent screen (PKCE + state)
//   GET  /callback         Google → here; code is exchanged; the popup is sent
//                          on to the app's own return page with a sealed,
//                          2-minute "handoff" in the URL fragment
//   POST /session          page → here with the handoff; sets the cookie and
//                          returns an access token
//   POST /token            page → here with the cookie; returns an access token
//   POST /signout          clears the cookie
//
// The popup ends on a page of the APP's origin, which passes the handoff to the
// app over a same-origin channel. It does not use `window.opener`: a sign-in
// page that isolates itself (Cross-Origin-Opener-Policy) cuts that link for the
// rest of the popup's life.
//
// The cookie is set by /session, not by /callback, on purpose: a cookie set
// during the popup's top-level navigation is a first-party cookie of this
// Worker, and browsers do not send that with a request made from another site's
// page. Set in response to the page's own request, with `Partitioned`, it is
// stored for (this Worker, that page's site) and sent back from that page.

import { randomToken, seal, sha256B64url, unseal } from './seal';

export interface Env {
  GOOGLE_CLIENT_ID: string;
  GOOGLE_CLIENT_SECRET: string;
  /** 32 random bytes, base64url. */
  COOKIE_KEY: string;
  /** Comma-separated exact URLs of the app's return page. Their origins are
   *  the only origins allowed to use the relay. */
  ALLOWED_RETURN_URLS: string;
}

export interface Deps {
  /** Injected so tests never reach Google. */
  fetch: typeof fetch;
  now: () => number;
}

export const DRIVE_SCOPE = 'https://www.googleapis.com/auth/drive.appdata';
const GOOGLE_AUTH = 'https://accounts.google.com/o/oauth2/v2/auth';
const GOOGLE_TOKEN = 'https://oauth2.googleapis.com/token';

const FLOW_COOKIE = 'pv_flow';
const REFRESH_COOKIE = 'pv_rt';
const FLOW_TTL_S = 600;
const HANDOFF_TTL_MS = 120_000;
/** Browsers cap cookie lifetime at about 400 days; each /token call renews it. */
const REFRESH_TTL_S = 400 * 24 * 60 * 60;
/** The page must send this header. A cross-site form cannot, so a request that
 *  carries it has passed a CORS preflight against the origin allow-list. */
const CSRF_HEADER = 'x-piano-visualizer';

interface Flow {
  state: string;
  verifier: string;
  returnUrl: string;
}
interface Handoff {
  refreshToken: string;
  origin: string;
  expiresAt: number;
}
interface RefreshCookie {
  refreshToken: string;
}

function allowedReturnUrls(env: Env): string[] {
  return env.ALLOWED_RETURN_URLS.split(',')
    .map((s) => s.trim())
    .filter(Boolean);
}

function allowedOrigins(env: Env): string[] {
  return allowedReturnUrls(env).map((u) => new URL(u).origin);
}

function readCookie(request: Request, name: string): string | null {
  const header = request.headers.get('cookie') ?? '';
  for (const part of header.split(';')) {
    const eq = part.indexOf('=');
    if (eq > 0 && part.slice(0, eq).trim() === name) return part.slice(eq + 1).trim();
  }
  return null;
}

function refreshCookie(value: string, maxAge: number): string {
  // SameSite=None: the page is on another site. Partitioned: stored per
  // top-level site, which is what lets browsers that block third-party cookies
  // keep it. HttpOnly: page scripts can never read the token.
  return `${REFRESH_COOKIE}=${value}; Max-Age=${maxAge}; Path=/; HttpOnly; Secure; SameSite=None; Partitioned`;
}

function flowCookie(value: string, maxAge: number): string {
  // First-party, only for the popup's round trip to Google and back.
  return `${FLOW_COOKIE}=${value}; Max-Age=${maxAge}; Path=/; HttpOnly; Secure; SameSite=Lax`;
}

function json(status: number, body: unknown, headers: Headers): Response {
  headers.set('content-type', 'application/json; charset=utf-8');
  headers.set('cache-control', 'no-store');
  return new Response(JSON.stringify(body), { status, headers });
}

function corsHeaders(origin: string): Headers {
  const h = new Headers();
  h.set('access-control-allow-origin', origin);
  h.set('access-control-allow-credentials', 'true');
  h.set('vary', 'Origin');
  return h;
}

/** Sends the popup on to the app's return page. The result rides in the URL
 *  fragment, which browsers do not send to any server. */
function backToApp(returnUrl: string, result: Record<string, string>): Response {
  return new Response(null, {
    status: 302,
    headers: {
      location: returnUrl + '#' + new URLSearchParams(result).toString(),
      'cache-control': 'no-store',
      'referrer-policy': 'no-referrer',
      'set-cookie': flowCookie('', 0),
    },
  });
}

interface GoogleTokenBody {
  access_token?: string;
  expires_in?: number;
  refresh_token?: string;
  scope?: string;
  error?: string;
}

async function googleToken(
  env: Env,
  deps: Deps,
  params: Record<string, string>
): Promise<{ status: number; body: GoogleTokenBody }> {
  const res = await deps.fetch(GOOGLE_TOKEN, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      client_id: env.GOOGLE_CLIENT_ID,
      client_secret: env.GOOGLE_CLIENT_SECRET,
      ...params,
    }).toString(),
  });
  let body: GoogleTokenBody = {};
  try {
    body = (await res.json()) as GoogleTokenBody;
  } catch {
    // Not JSON: treated as a failure by the callers below.
  }
  return { status: res.status, body };
}

/** An access token from a refresh token. `gone` means Google no longer honours
 *  the refresh token (revoked by the player, or expired): sign in again. */
async function refresh(
  env: Env,
  deps: Deps,
  refreshToken: string
): Promise<{ ok: true; accessToken: string; expiresIn: number } | { ok: false; gone: boolean }> {
  const { status, body } = await googleToken(env, deps, {
    grant_type: 'refresh_token',
    refresh_token: refreshToken,
  });
  if (status === 200 && body.access_token && typeof body.expires_in === 'number') {
    if (body.scope && !body.scope.split(' ').includes(DRIVE_SCOPE))
      return { ok: false, gone: true };
    return { ok: true, accessToken: body.access_token, expiresIn: body.expires_in };
  }
  return { ok: false, gone: body.error === 'invalid_grant' };
}

async function login(url: URL, env: Env): Promise<Response> {
  const returnUrl = url.searchParams.get('return') ?? '';
  if (!allowedReturnUrls(env).includes(returnUrl)) {
    return new Response('Unknown return page', { status: 400 });
  }
  const state = randomToken();
  const verifier = randomToken(48);
  const flow: Flow = { state, verifier, returnUrl };
  const target = new URL(GOOGLE_AUTH);
  target.search = new URLSearchParams({
    client_id: env.GOOGLE_CLIENT_ID,
    redirect_uri: url.origin + '/callback',
    response_type: 'code',
    scope: DRIVE_SCOPE,
    // A refresh token is issued only for offline access, and reliably only when
    // consent is asked for again.
    access_type: 'offline',
    prompt: 'consent',
    state,
    code_challenge: await sha256B64url(verifier),
    code_challenge_method: 'S256',
  }).toString();
  return new Response(null, {
    status: 302,
    headers: {
      location: target.toString(),
      'cache-control': 'no-store',
      'set-cookie': flowCookie(await seal(env.COOKIE_KEY, 'flow', flow), FLOW_TTL_S),
    },
  });
}

async function callback(request: Request, url: URL, env: Env, deps: Deps): Promise<Response> {
  const flow = await unseal<Flow>(env.COOKIE_KEY, 'flow', readCookie(request, FLOW_COOKIE));
  // Without our own flow cookie there is no page we can trust to send this to.
  if (!flow || !allowedReturnUrls(env).includes(flow.returnUrl)) {
    return new Response('Sign-in expired. Close this window and try again.', { status: 400 });
  }
  const fail = (error: string) => backToApp(flow.returnUrl, { error });
  if (url.searchParams.get('state') !== flow.state) return fail('state');
  if (url.searchParams.get('error')) return fail('denied');
  const code = url.searchParams.get('code');
  if (!code) return fail('denied');

  const { status, body } = await googleToken(env, deps, {
    grant_type: 'authorization_code',
    code,
    code_verifier: flow.verifier,
    redirect_uri: url.origin + '/callback',
  });
  if (status !== 200 || !body.refresh_token) return fail('exchange');
  // The player can untick the Drive permission on the consent screen.
  if (!(body.scope ?? '').split(' ').includes(DRIVE_SCOPE)) return fail('scope-denied');

  const handoff: Handoff = {
    refreshToken: body.refresh_token,
    origin: new URL(flow.returnUrl).origin,
    expiresAt: deps.now() + HANDOFF_TTL_MS,
  };
  return backToApp(flow.returnUrl, { handoff: await seal(env.COOKIE_KEY, 'handoff', handoff) });
}

async function session(request: Request, origin: string, env: Env, deps: Deps): Promise<Response> {
  const headers = corsHeaders(origin);
  let sealed: unknown;
  try {
    sealed = ((await request.json()) as { handoff?: unknown }).handoff;
  } catch {
    return json(400, { error: 'bad-request' }, headers);
  }
  const handoff = await unseal<Handoff>(
    env.COOKIE_KEY,
    'handoff',
    typeof sealed === 'string' ? sealed : null
  );
  if (!handoff || handoff.origin !== origin || handoff.expiresAt < deps.now()) {
    return json(401, { error: 'sign-in-required' }, headers);
  }
  const result = await refresh(env, deps, handoff.refreshToken);
  if (!result.ok) return json(result.gone ? 401 : 502, { error: 'sign-in-required' }, headers);
  const cookie: RefreshCookie = { refreshToken: handoff.refreshToken };
  headers.append(
    'set-cookie',
    refreshCookie(await seal(env.COOKIE_KEY, 'refresh', cookie), REFRESH_TTL_S)
  );
  return json(200, { access_token: result.accessToken, expires_in: result.expiresIn }, headers);
}

async function token(request: Request, origin: string, env: Env, deps: Deps): Promise<Response> {
  const headers = corsHeaders(origin);
  const sealed = readCookie(request, REFRESH_COOKIE);
  const cookie = await unseal<RefreshCookie>(env.COOKIE_KEY, 'refresh', sealed);
  if (!cookie) {
    if (sealed) headers.append('set-cookie', refreshCookie('', 0));
    return json(401, { error: 'sign-in-required' }, headers);
  }
  const result = await refresh(env, deps, cookie.refreshToken);
  if (!result.ok) {
    if (!result.gone) return json(502, { error: 'unavailable' }, headers);
    headers.append('set-cookie', refreshCookie('', 0));
    return json(401, { error: 'sign-in-required' }, headers);
  }
  // Re-issue so the cookie's lifetime counts from the last use.
  headers.append('set-cookie', refreshCookie(sealed as string, REFRESH_TTL_S));
  return json(200, { access_token: result.accessToken, expires_in: result.expiresIn }, headers);
}

export async function handle(request: Request, env: Env, deps: Deps): Promise<Response> {
  const url = new URL(request.url);

  if (request.method === 'GET' && url.pathname === '/login') return login(url, env);
  if (request.method === 'GET' && url.pathname === '/callback') {
    return callback(request, url, env, deps);
  }

  const isApi = ['/session', '/token', '/signout'].includes(url.pathname);
  if (!isApi) return new Response('Not found', { status: 404 });

  const origin = request.headers.get('origin') ?? '';
  if (!allowedOrigins(env).includes(origin)) return new Response('Forbidden', { status: 403 });

  if (request.method === 'OPTIONS') {
    const headers = corsHeaders(origin);
    headers.set('access-control-allow-methods', 'POST');
    headers.set('access-control-allow-headers', `content-type, ${CSRF_HEADER}`);
    headers.set('access-control-max-age', '600');
    return new Response(null, { status: 204, headers });
  }
  if (request.method !== 'POST') return new Response('Method not allowed', { status: 405 });
  if (!request.headers.get(CSRF_HEADER)) return new Response('Forbidden', { status: 403 });

  if (url.pathname === '/session') return session(request, origin, env, deps);
  if (url.pathname === '/token') return token(request, origin, env, deps);
  // /signout: forget the token in this browser. Google's grant is left alone;
  // revoking it would also sign out the player's other devices.
  const headers = corsHeaders(origin);
  headers.append('set-cookie', refreshCookie('', 0));
  return json(200, { ok: true }, headers);
}

export default {
  fetch(request: Request, env: Env): Promise<Response> {
    return handle(request, env, { fetch: (...a) => fetch(...a), now: () => Date.now() });
  },
};
