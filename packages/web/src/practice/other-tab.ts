// The app open in two tabs: when one saves progress, the other takes it in.
//
// `storage` events fire only in the OTHER tabs, so this never answers itself.
// During a section the records must not be replaced (see adoptOtherTab), so the
// news waits until the section is over.

const RETRY_MS = 3000;

export interface OtherTabDeps {
  target: Pick<Window, 'addEventListener'>;
  isBusy: () => boolean;
  /** Returns whether anything was taken in. */
  adopt: () => boolean;
  /** Redraw what shows progress. */
  onAdopted: () => void;
  storageKey?: string;
}

export function followOtherTabs(deps: OtherTabDeps): void {
  const key = deps.storageKey ?? 'pianoViz_practice_v1';
  let waiting = false;

  function take(): void {
    waiting = false;
    if (deps.isBusy()) {
      waiting = true;
      setTimeout(take, RETRY_MS);
      return;
    }
    if (deps.adopt()) deps.onAdopted();
  }

  deps.target.addEventListener('storage', (e) => {
    if ((e as StorageEvent).key === key && !waiting) take();
  });
}
