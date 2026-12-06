import { describe, it, expect, beforeEach } from 'vitest';
import { handle, DRIVE_SCOPE, type Deps, type Env } from '../src/index';
import { seal, unseal } from '../src/seal';

const APP = 'https://app.example';
const RETURN = APP + '/play/auth-return.html';
const BROKER = 'https://broker.example';
const KEY = 'AAECAwQFBgcICQoLDA0ODxAREhMUFRYXGBkaGxwdHh8'; // 32 bytes

const env: Env = {
  GOOGLE_CLIENT_ID: 'client-id',
  GOOGLE_CLIENT_SECRET: 'client-secret',
  COOKIE_KEY: KEY,
  ALLOWED_RETURN_URLS: `${RETURN}, https://second.example/auth-return.html`,
};

interface GoogleCall {
  url: string;
  params: URLSearchParams;
}

let now: number;
let googleCalls: GoogleCall[];
let googleReply: (params: URLSearchParams) => { status: number; body: unknown };
let deps: Deps;

beforeEach(() => {
  now = 1_000_000;
  googleCalls = [];
  googleReply = (params) =>
    params.get('grant_type') === 'authorization_code'
      ? {
          status: 200,
          body: {
            access_token: 'at-1',
            expires_in: 3599,
            refresh_token: 'rt-1',
            scope: DRIVE_SCOPE,
          },
        }
      : { status: 200, body: { access_token: 'at-2', expires_in: 3599, scope: DRIVE_SCOPE } };
  deps = {
    now: () => now,
    fetch: (async (url: string, init?: RequestInit) => {
      const params = new URLSearchParams(String(init?.body ?? ''));
      googleCalls.push({ url: String(url), params });
      const reply = googleReply(params);
      return new Response(JSON.stringify(reply.body), { status: reply.status });
    }) as unknown as typeof fetch,
  };
});

const cookieValue = (res: Response, name: string): string | null => {
  for (const line of res.headers.getSetCookie()) {
    if (line.startsWith(name + '=')) return line.slice(name.length + 1).split(';')[0];
  }
  return null;
};
const cookieLine = (res: Response, name: string): string =>
  res.headers.getSetCookie().find((l) => l.startsWith(name + '=')) ?? '';

const api = (
  path: string,
  init: { cookie?: string; body?: unknown; origin?: string; csrf?: boolean } = {}
) =>
  handle(
    new Request(BROKER + path, {
      method: 'POST',
      headers: {
        origin: init.origin ?? APP,
        ...(init.csrf === false ? {} : { 'x-piano-visualizer': '1' }),
        ...(init.cookie ? { cookie: init.cookie } : {}),
        'content-type': 'application/json',
      },
      body: JSON.stringify(init.body ?? {}),
    }),
    env,
    deps
  );

/** Runs /login and /callback; `page` is where the popup is sent afterwards. */
async function signInThroughPopup(query = ''): Promise<{ page: string; res: Response }> {
  const login = await handle(
    new Request(`${BROKER}/login?return=${encodeURIComponent(RETURN)}`),
    env,
    deps
  );
  const state = new URL(login.headers.get('location')!).searchParams.get('state')!;
  const res = await handle(
    new Request(`${BROKER}/callback?state=${state}&code=the-code${query}`, {
      headers: { cookie: 'pv_flow=' + cookieValue(login, 'pv_flow') },
    }),
    env,
    deps
  );
  return { page: res.headers.get('location') ?? (await res.text()), res };
}

const fragment = (page: string): URLSearchParams => new URLSearchParams(page.split('#')[1] ?? '');
const handoffFrom = (page: string): string => fragment(page).get('handoff')!;

describe('GET /login', () => {
  it('sends the popup to Google asking for offline access to the app folder only', async () => {
    const res = await handle(
      new Request(`${BROKER}/login?return=${encodeURIComponent(RETURN)}`),
      env,
      deps
    );
    expect(res.status).toBe(302);
    const target = new URL(res.headers.get('location')!);
    expect(target.origin + target.pathname).toBe('https://accounts.google.com/o/oauth2/v2/auth');
    const q = target.searchParams;
    expect(q.get('client_id')).toBe('client-id');
    expect(q.get('redirect_uri')).toBe(BROKER + '/callback');
    expect(q.get('scope')).toBe(DRIVE_SCOPE);
    expect(q.get('access_type')).toBe('offline');
    expect(q.get('prompt')).toBe('consent');
    expect(q.get('code_challenge_method')).toBe('S256');
    expect(q.get('state')).toBeTruthy();
    // The secret never appears in what the browser is sent.
    expect(res.headers.get('location')).not.toContain('client-secret');
    expect(cookieLine(res, 'pv_flow')).toMatch(/HttpOnly; Secure; SameSite=Lax/);
  });

  it('refuses a return page that is not on the allow-list, even on an allowed origin', async () => {
    const other = await handle(
      new Request(`${BROKER}/login?return=${encodeURIComponent(APP + '/other.html')}`),
      env,
      deps
    );
    expect(other.status).toBe(400);
    const res = await handle(
      new Request(
        `${BROKER}/login?return=${encodeURIComponent('https://evil.example/auth-return.html')}`
      ),
      env,
      deps
    );
    expect(res.status).toBe(400);
    expect(res.headers.get('location')).toBeNull();
  });
});

describe('GET /callback', () => {
  it('exchanges the code with the secret and PKCE verifier, and hands off to the return page only', async () => {
    const { page, res } = await signInThroughPopup();
    const call = googleCalls[0];
    expect(call.url).toBe('https://oauth2.googleapis.com/token');
    expect(call.params.get('grant_type')).toBe('authorization_code');
    expect(call.params.get('code')).toBe('the-code');
    expect(call.params.get('client_secret')).toBe('client-secret');
    expect(call.params.get('code_verifier')).toBeTruthy();
    expect(call.params.get('redirect_uri')).toBe(BROKER + '/callback');

    expect(res.status).toBe(302);
    expect(page.split('#')[0]).toBe(RETURN);
    // Neither token is readable in the URL; the refresh token is sealed.
    expect(page).not.toContain('rt-1');
    expect(page).not.toContain('at-1');
    const handoff = await unseal<{ refreshToken: string }>(KEY, 'handoff', handoffFrom(page));
    expect(handoff?.refreshToken).toBe('rt-1');
    // The refresh cookie is NOT set here (it would be first-party to the popup).
    expect(cookieValue(res, 'pv_rt')).toBeNull();
    // The one-use flow cookie is cleared.
    expect(cookieLine(res, 'pv_flow')).toMatch(/Max-Age=0/);
  });

  it('rejects a callback without our flow cookie', async () => {
    const res = await handle(new Request(`${BROKER}/callback?state=x&code=y`), env, deps);
    expect(res.status).toBe(400);
    expect(googleCalls).toHaveLength(0);
  });

  it('rejects a state that does not match the flow', async () => {
    const login = await handle(
      new Request(`${BROKER}/login?return=${encodeURIComponent(RETURN)}`),
      env,
      deps
    );
    const res = await handle(
      new Request(`${BROKER}/callback?state=forged&code=the-code`, {
        headers: { cookie: 'pv_flow=' + cookieValue(login, 'pv_flow') },
      }),
      env,
      deps
    );
    expect(fragment(res.headers.get('location')!).get('error')).toBe('state');
    expect(googleCalls).toHaveLength(0);
  });

  it('reports a player who declined, without calling Google', async () => {
    const { page } = await signInThroughPopup('&error=access_denied');
    expect(fragment(page).get('error')).toBe('denied');
    expect(googleCalls).toHaveLength(0);
  });

  it('reports a player who unticked the Drive permission', async () => {
    googleReply = () => ({
      status: 200,
      body: { access_token: 'at', expires_in: 3599, refresh_token: 'rt', scope: 'openid' },
    });
    const { page } = await signInThroughPopup();
    expect(fragment(page).get('error')).toBe('scope-denied');
    expect(fragment(page).get('handoff')).toBeNull();
  });

  it('fails when Google returns no refresh token', async () => {
    googleReply = () => ({
      status: 200,
      body: { access_token: 'at', expires_in: 3599, scope: DRIVE_SCOPE },
    });
    const { page } = await signInThroughPopup();
    expect(fragment(page).get('error')).toBe('exchange');
  });
});

describe('POST /session', () => {
  it('turns a handoff into an HttpOnly partitioned cookie and an access token', async () => {
    const { page } = await signInThroughPopup();
    const res = await api('/session', { body: { handoff: handoffFrom(page) } });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ access_token: 'at-2', expires_in: 3599 });
    const line = cookieLine(res, 'pv_rt');
    expect(line).toMatch(/HttpOnly; Secure; SameSite=None; Partitioned/);
    expect(line).not.toContain('rt-1');
    expect(res.headers.get('access-control-allow-origin')).toBe(APP);
    expect(res.headers.get('access-control-allow-credentials')).toBe('true');
  });

  it('refuses a handoff after two minutes', async () => {
    const { page } = await signInThroughPopup();
    now += 121_000;
    const res = await api('/session', { body: { handoff: handoffFrom(page) } });
    expect(res.status).toBe(401);
    expect(cookieValue(res, 'pv_rt')).toBeNull();
  });

  it('refuses a handoff presented by another allowed origin', async () => {
    const { page } = await signInThroughPopup();
    const res = await api('/session', {
      body: { handoff: handoffFrom(page) },
      origin: 'https://second.example',
    });
    expect(res.status).toBe(401);
  });

  it('refuses a refresh cookie replayed as a handoff', async () => {
    const forged = await seal(KEY, 'refresh', {
      refreshToken: 'rt-1',
      origin: APP,
      expiresAt: now + 60_000,
    });
    const res = await api('/session', { body: { handoff: forged } });
    expect(res.status).toBe(401);
  });
});

describe('POST /token', () => {
  async function cookieAfterSignIn(): Promise<string> {
    const { page } = await signInThroughPopup();
    const res = await api('/session', { body: { handoff: handoffFrom(page) } });
    return 'pv_rt=' + cookieValue(res, 'pv_rt');
  }

  it('returns a fresh access token for the cookie, with no player action', async () => {
    const cookie = await cookieAfterSignIn();
    googleCalls.length = 0;
    const res = await api('/token', { cookie });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ access_token: 'at-2', expires_in: 3599 });
    expect(googleCalls[0].params.get('grant_type')).toBe('refresh_token');
    expect(googleCalls[0].params.get('refresh_token')).toBe('rt-1');
    // The response body never carries the refresh token.
    expect(cookieLine(res, 'pv_rt')).toMatch(/Max-Age=34560000/);
  });

  it('asks for sign-in when there is no cookie', async () => {
    const res = await api('/token');
    expect(res.status).toBe(401);
    expect(googleCalls).toHaveLength(0);
  });

  it('asks for sign-in and clears the cookie when Google has revoked the token', async () => {
    const cookie = await cookieAfterSignIn();
    googleReply = () => ({ status: 400, body: { error: 'invalid_grant' } });
    const res = await api('/token', { cookie });
    expect(res.status).toBe(401);
    expect(cookieLine(res, 'pv_rt')).toMatch(/^pv_rt=; Max-Age=0/);
  });

  it('keeps the cookie when Google is merely unavailable', async () => {
    const cookie = await cookieAfterSignIn();
    googleReply = () => ({ status: 503, body: {} });
    const res = await api('/token', { cookie });
    expect(res.status).toBe(502);
    expect(cookieValue(res, 'pv_rt')).toBeNull();
  });

  it('ignores a cookie that was tampered with', async () => {
    const res = await api('/token', { cookie: 'pv_rt=AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA' });
    expect(res.status).toBe(401);
    expect(googleCalls).toHaveLength(0);
  });
});

describe('request guards', () => {
  it('refuses an API call from an origin that is not on the allow-list', async () => {
    const res = await api('/token', { origin: 'https://evil.example' });
    expect(res.status).toBe(403);
    expect(res.headers.get('access-control-allow-origin')).toBeNull();
  });

  it('refuses an API call without the custom header (a cross-site form)', async () => {
    const res = await api('/token', { csrf: false });
    expect(res.status).toBe(403);
  });

  it('answers the preflight for an allowed origin only', async () => {
    const pre = (origin: string) =>
      handle(new Request(BROKER + '/token', { method: 'OPTIONS', headers: { origin } }), env, deps);
    const ok = await pre(APP);
    expect(ok.status).toBe(204);
    expect(ok.headers.get('access-control-allow-headers')).toContain('x-piano-visualizer');
    expect((await pre('https://evil.example')).status).toBe(403);
  });

  it('signs out by clearing the cookie, without revoking the grant at Google', async () => {
    const res = await api('/signout', { cookie: 'pv_rt=whatever' });
    expect(res.status).toBe(200);
    expect(cookieLine(res, 'pv_rt')).toMatch(/Max-Age=0/);
    expect(googleCalls).toHaveLength(0);
  });

  it('has no other routes', async () => {
    expect((await handle(new Request(BROKER + '/'), env, deps)).status).toBe(404);
  });
});
