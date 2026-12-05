// Lazy vendor chunks: OSMD (~1.2 MB / ~320 KB gzip) and JSZip are only needed
// once a score is opened, so they must not be on the boot path.
//
// They used to be statically imported by main.ts just to pin them on
// globalThis for console debugging, which put OSMD's download + parse + execute
// in front of first paint on every launch, including free play, which never
// draws a score at all.
//
// Each loader shares ONE promise, so concurrent callers collapse to a single
// fetch, and a failed load (offline before the service worker has the chunk) is
// not cached: the next call tries again.
//
// Tone stays a static import on purpose. Its consumers read `Tone.now()` /
// `Tone.Transport` synchronously from ~25 modules, and `Tone.start()` has to run
// inside the user gesture that unlocks audio on iOS. A dynamic import in front
// of it puts a network round trip between the tap and the unlock.

import type * as OSMD from 'opensheetmusicdisplay';
import type JSZipType from 'jszip';

type OsmdModule = typeof OSMD;
type JSZipCtor = typeof JSZipType;

let osmdPromise: Promise<OsmdModule> | null = null;
let osmdModule: OsmdModule | null = null;
let jszipPromise: Promise<JSZipCtor> | null = null;

const pin = (name: string, value: unknown): void => {
  // Console-debug surface + the dev-mode self-test, same names as before.
  (globalThis as Record<string, unknown>)[name] = value;
};

export function loadOsmd(): Promise<OsmdModule> {
  if (!osmdPromise) {
    osmdPromise = import('opensheetmusicdisplay').then(
      (m) => {
        osmdModule = m;
        pin('opensheetmusicdisplay', m);
        return m;
      },
      (e: unknown) => {
        osmdPromise = null;
        throw e;
      }
    );
  }
  return osmdPromise;
}

/** The OSMD module if it has finished loading, else null. For synchronous
 *  readers that only run after a score is on screen (the cursor). */
export function getLoadedOsmd(): OsmdModule | null {
  return osmdModule;
}

export function loadJSZip(): Promise<JSZipCtor> {
  if (!jszipPromise) {
    jszipPromise = import('jszip').then(
      (m) => {
        const ctor = (m as { default?: JSZipCtor }).default ?? (m as unknown as JSZipCtor);
        pin('JSZip', ctor);
        return ctor;
      },
      (e: unknown) => {
        jszipPromise = null;
        throw e;
      }
    );
  }
  return jszipPromise;
}

/** Warm both chunks once the page is idle, so the first song open does not pay
 *  the download + evaluation. Idle-until-urgent: a song opened before this
 *  fires simply awaits the same promise. Failures are silent (offline first
 *  visit); the real call site reports them. */
export function warmVendorChunksWhenIdle(delayMs = 2500): void {
  const run = (): void => {
    void loadOsmd().catch(() => undefined);
    void loadJSZip().catch(() => undefined);
  };
  const idle = (
    globalThis as {
      requestIdleCallback?: (cb: () => void, opts?: { timeout: number }) => unknown;
    }
  ).requestIdleCallback;
  setTimeout(() => {
    if (idle) idle(run, { timeout: 4000 });
    else run();
  }, delayMs);
}
