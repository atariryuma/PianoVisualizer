// Web sign-in through the sign-in relay (packages/auth-broker).
//
// The GIS token model in cloud-provider-google.ts gives the browser a token
// that lasts an hour and lives in memory, so every reload needs a tap. With a
// relay configured, the browser instead holds an encrypted, HttpOnly cookie on
// the relay, and asks it for a fresh access token whenever it needs one. No tap
// after the first sign-in, and page scripts never see the long-lived token.
//
// Drive requests still go straight from the browser to Google. Only the token
// exchange goes through the relay.

import type { DriveRequest, DriveResponse, DriveTransport } from './cloud-provider-google';

export const AUTH_CHANNEL = 'piano-visualizer-auth';
/** The relay refuses API calls without it (see CSRF_HEADER there). */
const RELAY_HEADER = 'X-Piano-Visualizer';
/** A player who walks away from the popup must not leave sign-in hanging. */
const SIGN_IN_TIMEOUT_MS = 5 * 60 * 1000;

interface AuthMessage {
  type?: string;
  handoff?: string;
  error?: string;
}

interface ChannelLike {
  onmessage: ((e: { data: unknown }) => void) | null;
  close(): void;
}

export interface BrokerEnv {
  fetch: typeof fetch;
  /** Must be called synchronously inside the player's tap. */
  openPopup(url: string): unknown | null;
  openChannel(name: string): ChannelLike;
  /** Absolute URL of auth-return.html for this deployment. */
  returnUrl(): string;
  now(): number;
  setTimeout(fn: () => void, ms: number): unknown;
  clearTimeout(id: unknown): void;
}

function browserEnv(): BrokerEnv {
  return {
    fetch: (...a) => fetch(...a),
    openPopup: (url) => window.open(url, AUTH_CHANNEL, 'popup,width=500,height=650'),
    openChannel: (name) => {
      const channel = new BroadcastChannel(name);
      const like: ChannelLike = { onmessage: null, close: () => channel.close() };
      channel.onmessage = (e) => like.onmessage?.({ data: e.data });
      return like;
    },
    returnUrl: () => new URL('auth-return.html', document.baseURI).href,
    now: () => Date.now(),
    setTimeout: (fn, ms) => setTimeout(fn, ms),
    clearTimeout: (id) => clearTimeout(id as ReturnType<typeof setTimeout>),
  };
}

export function createBrokerTransport(
  brokerUrl: string,
  env: BrokerEnv = browserEnv()
): DriveTransport {
  const base = brokerUrl.replace(/\/+$/, '');
  let token: string | null = null;
  let expiresAt = 0;
  /** One renewal at a time: a burst of Drive requests shares it. */
  let renewing: Promise<boolean> | null = null;
  /** Counts sign-outs, so that a renewal started before one is not used after. */
  let signOuts = 0;
  /** A request made meanwhile must not start another renewal. */
  let signingOut = false;
  /** Cancels the sign-in in flight when the player taps again. */
  let cancelPending: (() => void) | null = null;

  function accept(body: { access_token?: unknown; expires_in?: unknown }): boolean {
    const lifetime = Number(body.expires_in);
    if (typeof body.access_token !== 'string' || !Number.isFinite(lifetime) || lifetime <= 60) {
      return false;
    }
    token = body.access_token;
    expiresAt = env.now() + (lifetime - 60) * 1000;
    return true;
  }

  function post(path: string, body?: unknown): Promise<Response> {
    return env.fetch(base + path, {
      method: 'POST',
      // The cookie is the relay's, on another site: it must be asked for.
      credentials: 'include',
      headers: { 'Content-Type': 'application/json', [RELAY_HEADER]: '1' },
      body: JSON.stringify(body ?? {}),
    });
  }

  /** A fresh access token from the cookie. False = the relay has no usable
   *  sign-in for this browser. Throws when the relay cannot be reached, which
   *  is not the same thing and must not show as "sign in again". */
  function renew(): Promise<boolean> {
    const before = signOuts;
    renewing ??= (async () => {
      try {
        const res = await post('/token');
        if (res.status === 401) return false;
        if (!res.ok) throw new Error('sign-in relay unavailable: ' + res.status);
        const body = (await res.json()) as { access_token?: unknown; expires_in?: unknown };
        return before === signOuts && accept(body);
      } finally {
        renewing = null;
      }
    })();
    return renewing;
  }

  return {
    async signIn() {
      cancelPending?.();
      // The popup must open inside the tap: nothing may be awaited before it.
      const popup = env.openPopup(base + '/login?return=' + encodeURIComponent(env.returnUrl()));
      if (!popup) throw new Error('popup_failed_to_open');
      const message = await new Promise<AuthMessage>((resolve, reject) => {
        const channel = env.openChannel(AUTH_CHANNEL);
        const done = () => {
          env.clearTimeout(timer);
          channel.close();
          cancelPending = null;
        };
        const timer = env.setTimeout(() => {
          done();
          reject(new Error('popup_closed'));
        }, SIGN_IN_TIMEOUT_MS);
        cancelPending = () => {
          done();
          reject(new Error('popup_closed'));
        };
        channel.onmessage = (e) => {
          const data = e.data as AuthMessage | null;
          if (!data || data.type !== AUTH_CHANNEL) return;
          done();
          resolve(data);
        };
      });
      if (!message.handoff) throw new Error(message.error ?? 'sign-in failed');
      const res = await post('/session', { handoff: message.handoff });
      if (!res.ok) throw new Error('sign-in failed');
      if (!accept((await res.json()) as { access_token?: unknown; expires_in?: unknown })) {
        throw new Error('invalid token lifetime');
      }
    },
    async signOut() {
      token = null;
      expiresAt = 0;
      signOuts++;
      // Every renewal hands the browser the cookie anew. One still under way
      // would put it back after /signout had cleared it, and the next visit
      // would be signed in again.
      signingOut = true;
      try {
        await renewing?.catch(() => {});
        // Forget the cookie. Google's grant is left alone: revoking it would also
        // sign out the player's other devices.
        await post('/signout');
      } finally {
        signingOut = false;
      }
    },
    async request(req: DriveRequest): Promise<DriveResponse> {
      if (!token || env.now() >= expiresAt) {
        if (signingOut || !(await renew())) return { status: 401, body: '' };
      }
      const res = await env.fetch('https://www.googleapis.com' + req.path, {
        method: req.method,
        headers: {
          Authorization: 'Bearer ' + token,
          ...(req.contentType ? { 'Content-Type': req.contentType } : null),
        },
        body: req.body,
      });
      return { status: res.status, body: await res.text() };
    },
  };
}
