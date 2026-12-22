import { describe, it, expect, vi, beforeEach } from 'vitest';
import {
  AUTH_CHANNEL,
  createBrokerTransport,
  type BrokerEnv,
} from '../../src/sync/cloud-broker-transport';
import {
  createGoogleDriveProvider,
  createGoogleProviderForPlatform,
} from '../../src/sync/cloud-provider-google';
import { CloudAuthError } from '../../src/sync/cloud-sync';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const RELAY = 'https://relay.example';
const RETURN = 'https://app.example/play/auth-return.html';

interface Call {
  url: string;
  init: RequestInit;
}

function harness() {
  const calls: Call[] = [];
  let now = 1_000_000;
  let relay: (path: string, body: unknown) => { status: number; body?: unknown } = () => ({
    status: 401,
  });
  const channels: Array<{ onmessage: ((e: { data: unknown }) => void) | null; closed: boolean }> =
    [];
  const popups: string[] = [];
  let popupBlocked = false;
  const timers: Array<() => void> = [];

  const env: BrokerEnv = {
    fetch: (async (url: string, init: RequestInit = {}) => {
      calls.push({ url, init });
      if (url.startsWith(RELAY)) {
        const reply = relay(url.slice(RELAY.length), JSON.parse(String(init.body ?? '{}')));
        return new Response(JSON.stringify(reply.body ?? {}), { status: reply.status });
      }
      return new Response('{"files":[]}', { status: 200 });
    }) as unknown as typeof fetch,
    openPopup: (url) => {
      popups.push(url);
      return popupBlocked ? null : {};
    },
    openChannel: () => {
      const c = { onmessage: null, closed: false, close: () => void (c.closed = true) };
      channels.push(c);
      return c;
    },
    returnUrl: () => RETURN,
    now: () => now,
    setTimeout: (fn) => timers.push(fn),
    clearTimeout: () => undefined,
  };
  return {
    env,
    calls,
    channels,
    popups,
    timers,
    relayCalls: () => calls.filter((c) => c.url.startsWith(RELAY)),
    driveCalls: () => calls.filter((c) => c.url.startsWith('https://www.googleapis.com')),
    setRelay: (fn: typeof relay) => void (relay = fn),
    blockPopups: () => void (popupBlocked = true),
    advance: (ms: number) => void (now += ms),
    /** What auth-return.html broadcasts. */
    popupReturns: (data: unknown) => channels[channels.length - 1].onmessage?.({ data }),
  };
}

const TOKEN = { status: 200, body: { access_token: 'at-1', expires_in: 3600 } };

describe('createBrokerTransport', () => {
  let h: ReturnType<typeof harness>;
  beforeEach(() => {
    h = harness();
  });

  it('gets a token from the relay cookie on the first request, with no sign-in', async () => {
    h.setRelay((path) => (path === '/token' ? TOKEN : { status: 404 }));
    const provider = createGoogleDriveProvider(createBrokerTransport(RELAY + '/', h.env));
    await expect(provider.read()).resolves.toBeNull();
    const [renew] = h.relayCalls();
    expect(renew.url).toBe(RELAY + '/token');
    expect(renew.init.credentials).toBe('include');
    expect((renew.init.headers as Record<string, string>)['X-Piano-Visualizer']).toBe('1');
    expect((h.driveCalls()[0].init.headers as Record<string, string>).Authorization).toBe(
      'Bearer at-1'
    );
    expect(h.popups).toHaveLength(0);
  });

  it('reports "sign in again" when the relay has no sign-in for this browser', async () => {
    const provider = createGoogleDriveProvider(createBrokerTransport(RELAY, h.env));
    await expect(provider.read()).rejects.toBeInstanceOf(CloudAuthError);
    expect(h.driveCalls()).toHaveLength(0);
  });

  it('does not report "sign in again" when the relay is merely unreachable', async () => {
    h.setRelay(() => ({ status: 502 }));
    const provider = createGoogleDriveProvider(createBrokerTransport(RELAY, h.env));
    const err = await provider.read().catch((e: unknown) => e);
    expect(err).toBeInstanceOf(Error);
    expect(err).not.toBeInstanceOf(CloudAuthError);
  });

  it('renews once for a burst of requests, and again only after expiry', async () => {
    h.setRelay(() => TOKEN);
    const transport = createBrokerTransport(RELAY, h.env);
    const req = { method: 'GET' as const, path: '/drive/v3/files' };
    await Promise.all([transport.request(req), transport.request(req), transport.request(req)]);
    expect(h.relayCalls()).toHaveLength(1);
    h.advance(3539 * 1000);
    await transport.request(req);
    expect(h.relayCalls()).toHaveLength(1);
    h.advance(2000);
    await transport.request(req);
    expect(h.relayCalls()).toHaveLength(2);
  });

  it('opens the popup inside the tap, then trades the handoff for a session', async () => {
    h.setRelay((path, body) =>
      path === '/session' && (body as { handoff?: string }).handoff === 'sealed'
        ? TOKEN
        : { status: 401 }
    );
    const transport = createBrokerTransport(RELAY, h.env);
    const signedIn = transport.signIn();
    // Synchronously: before anything was awaited.
    expect(h.popups).toEqual([RELAY + '/login?return=' + encodeURIComponent(RETURN)]);
    expect(h.relayCalls()).toHaveLength(0);
    h.popupReturns({ type: AUTH_CHANNEL, handoff: 'sealed' });
    await signedIn;
    expect(h.channels[0].closed).toBe(true);
    await transport.request({ method: 'GET', path: '/drive/v3/files' });
    // The session's own token is used: no extra /token call.
    expect(h.relayCalls().map((c) => c.url)).toEqual([RELAY + '/session']);
  });

  it('ignores unrelated messages on the channel', async () => {
    h.setRelay(() => TOKEN);
    const transport = createBrokerTransport(RELAY, h.env);
    let settled = false;
    const signedIn = transport.signIn().then(() => void (settled = true));
    h.popupReturns({ type: 'something-else', handoff: 'x' });
    h.popupReturns(null);
    await Promise.resolve();
    expect(settled).toBe(false);
    h.popupReturns({ type: AUTH_CHANNEL, handoff: 'sealed' });
    await signedIn;
  });

  it('passes on why sign-in failed', async () => {
    const transport = createBrokerTransport(RELAY, h.env);
    const denied = transport.signIn();
    h.popupReturns({ type: AUTH_CHANNEL, error: 'scope-denied' });
    await expect(denied).rejects.toThrow('scope-denied');
    expect(h.relayCalls()).toHaveLength(0);
  });

  it('fails at once when the popup is blocked', async () => {
    h.blockPopups();
    await expect(createBrokerTransport(RELAY, h.env).signIn()).rejects.toThrow(
      'popup_failed_to_open'
    );
    expect(h.channels).toHaveLength(0);
  });

  it('gives up on an abandoned popup, and a second tap replaces the first', async () => {
    const transport = createBrokerTransport(RELAY, h.env);
    const first = transport.signIn();
    const firstFailed = expect(first).rejects.toThrow('popup_closed');
    const second = transport.signIn();
    await firstFailed;
    expect(h.channels[0].closed).toBe(true);
    const secondFailed = expect(second).rejects.toThrow('popup_closed');
    h.timers[1]();
    await secondFailed;
  });

  it('signs out by clearing the relay cookie and forgetting the token', async () => {
    h.setRelay((path) => (path === '/token' ? TOKEN : { status: 200, body: { ok: true } }));
    const transport = createBrokerTransport(RELAY, h.env);
    await transport.request({ method: 'GET', path: '/drive/v3/files' });
    await transport.signOut();
    expect(h.relayCalls().map((c) => c.url)).toEqual([RELAY + '/token', RELAY + '/signout']);
    h.setRelay(() => ({ status: 401 }));
    await expect(transport.request({ method: 'GET', path: '/x' })).resolves.toEqual({
      status: 401,
      body: '',
    });
  });
});

describe('signing out while a token is being renewed', () => {
  it('clears the cookie only after the renewal, whose token is not used', async () => {
    const h = harness();
    const order: string[] = [];
    let answer!: () => void;
    const fetchNow = h.env.fetch;
    h.setRelay(() => TOKEN);
    h.env.fetch = (async (url: string, init?: RequestInit) => {
      if (url === RELAY + '/token') {
        await new Promise<void>((r) => (answer = r));
        order.push('cookie set by /token');
      } else if (url === RELAY + '/signout') order.push('cookie cleared');
      return fetchNow(url, init);
    }) as unknown as typeof fetch;
    const transport = createBrokerTransport(RELAY, h.env);
    const request = transport.request({ method: 'GET', path: '/drive/v3/files' });
    const out = transport.signOut();
    await new Promise((r) => setTimeout(r, 0));
    answer();
    await out;
    expect(order).toEqual(['cookie set by /token', 'cookie cleared']);
    await expect(request).resolves.toEqual({ status: 401, body: '' });
    expect(h.driveCalls()).toHaveLength(0);
  });

  it('a request made during the sign-out does not renew the cookie', async () => {
    const h = harness();
    h.setRelay(() => TOKEN);
    const transport = createBrokerTransport(RELAY, h.env);
    const out = transport.signOut();
    const request = transport.request({ method: 'GET', path: '/x' });
    await expect(request).resolves.toEqual({ status: 401, body: '' });
    await out;
    expect(h.relayCalls().map((c) => c.url)).toEqual([RELAY + '/signout']);
  });

  it('a renewal that fails does not stop the sign-out', async () => {
    const h = harness();
    h.setRelay((path) => ({ status: path === '/token' ? 503 : 200 }));
    const transport = createBrokerTransport(RELAY, h.env);
    const request = transport.request({ method: 'GET', path: '/x' });
    const failed = expect(request).rejects.toThrow('unavailable');
    await transport.signOut();
    await failed;
    expect(h.relayCalls().map((c) => c.url)).toContain(RELAY + '/signout');
  });
});

describe('relay selection', () => {
  it('uses the relay on the web only when one is configured', async () => {
    const fetchMock = vi.fn(async () => new Response('{}', { status: 401 }));
    vi.stubGlobal('fetch', fetchMock);
    const withRelay = createGoogleProviderForPlatform(undefined, {
      ios: 'ios',
      web: 'web',
      broker: RELAY,
    });
    await expect(withRelay!.read()).rejects.toBeInstanceOf(CloudAuthError);
    expect(fetchMock).toHaveBeenCalledWith(RELAY + '/token', expect.anything());
    fetchMock.mockClear();
    const without = createGoogleProviderForPlatform(undefined, { ios: 'ios', web: 'web' });
    await expect(without!.read()).rejects.toBeInstanceOf(CloudAuthError);
    expect(fetchMock).not.toHaveBeenCalled();
    vi.unstubAllGlobals();
  });

  it('the shipped return page forwards only the two known fields', () => {
    const html = readFileSync(join(__dirname, '..', '..', 'public', 'auth-return.html'), 'utf8');
    expect(html).toContain(`new BroadcastChannel('${AUTH_CHANNEL}')`);
    expect(html).toContain(`type: '${AUTH_CHANNEL}'`);
    expect(html).toContain("params.get('handoff')");
    expect(html).toContain("params.get('error')");
    // It loads nothing and talks to no server.
    expect(html).not.toMatch(/src=|fetch\(|XMLHttpRequest/);
  });
});
