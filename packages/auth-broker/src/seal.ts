// Authenticated encryption for the values this Worker hands to a browser.
//
// The Worker keeps no database. What it must remember between two requests (the
// sign-in in flight, the refresh token) is sealed with a key only the Worker
// holds and given to the browser to carry. A sealed value is useless to anyone
// else, and one sealed for a purpose cannot be replayed for another: the
// purpose is bound in as additional authenticated data.

const b64url = {
  encode(bytes: Uint8Array): string {
    let s = '';
    for (const b of bytes) s += String.fromCharCode(b);
    return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  },
  decode(text: string): Uint8Array<ArrayBuffer> {
    const s = atob(text.replace(/-/g, '+').replace(/_/g, '/'));
    const out = new Uint8Array(s.length);
    for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i);
    return out;
  },
};

export type SealPurpose = 'flow' | 'handoff' | 'refresh';

async function importKey(keyB64: string): Promise<CryptoKey> {
  const raw = b64url.decode(keyB64);
  if (raw.length !== 32) throw new Error('COOKIE_KEY must be 32 bytes, base64url');
  return crypto.subtle.importKey('raw', raw, 'AES-GCM', false, ['encrypt', 'decrypt']);
}

export async function seal(keyB64: string, purpose: SealPurpose, value: unknown): Promise<string> {
  const key = await importKey(keyB64);
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv, additionalData: new TextEncoder().encode(purpose) },
    key,
    new TextEncoder().encode(JSON.stringify(value))
  );
  const out = new Uint8Array(12 + ct.byteLength);
  out.set(iv, 0);
  out.set(new Uint8Array(ct), 12);
  return b64url.encode(out);
}

/** The sealed value, or null for anything that is not ours, was sealed for
 *  another purpose, or was tampered with. Never throws on bad input. */
export async function unseal<T>(
  keyB64: string,
  purpose: SealPurpose,
  text: string | null | undefined
): Promise<T | null> {
  if (!text) return null;
  try {
    const bytes = b64url.decode(text);
    if (bytes.length < 13) return null;
    const key = await importKey(keyB64);
    const pt = await crypto.subtle.decrypt(
      {
        name: 'AES-GCM',
        iv: bytes.slice(0, 12),
        additionalData: new TextEncoder().encode(purpose),
      },
      key,
      bytes.slice(12)
    );
    return JSON.parse(new TextDecoder().decode(pt)) as T;
  } catch {
    return null;
  }
}

export function randomToken(bytes = 32): string {
  return b64url.encode(crypto.getRandomValues(new Uint8Array(bytes)));
}

export async function sha256B64url(text: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return b64url.encode(new Uint8Array(digest));
}
