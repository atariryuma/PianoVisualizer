// Practice progress persistence — Phase 0d batch 37.
//
// Thin facade around @piano/core/state/practice-progress (pure
// schema/migration logic) + @piano/core/state/streak (daily-streak
// math). Wraps both with the shell's localStorage I/O so callers
// don't have to thread loadJSON/saveJSON + the singleton storage
// key through every callsite.
//
// Concerns:
//
//   1. load() — read + migrate the persisted blob via
//      PianoCore.migrateAndDefaultProgress. Returns a populated
//      PracticeProgress (never null — empty payload yields the
//      defaults).
//
//   2. save() — write practice.progress back. Idempotent. The
//      JSON storage layer handles QuotaExceededError silently
//      (one-shot warning).
//
//   3. songProg(songId) — lazy per-song state lookup. The
//      practice flow's UI reads this once per render to surface
//      best-stars / unlock state for the current song.
//
//   4. recordPracticeDay() — daily-streak reducer + persist.
//      Uses today's local-date key (`formatDateKey(new Date())`).
//      No-op when practice.progress hasn't been loaded yet (boot
//      race guard).
//
//   5. adoptOtherTab() — the app open in two tabs shares one stored
//      document. save() joins what the other tab wrote instead of
//      overwriting it; this brings it into the running tab.
//
// The factory closes over the storage adapter + the practice ref
// so the legacy shell's 4 short names (loadPracticeProgress,
// savePracticeProgress, songProg, recordPracticeDay) become 1-line
// forwarders.

import type { PracticeProgress as CoreProgress, SongProgress } from '@piano/core';

/** The persisted document and its per-song slice, as @piano/core defines
 *  them. (These were opaque records once, which made the shell cast every
 *  PianoCore function it handed in.) */
export type PracticeProgressData = CoreProgress;
export type SongProgressData = SongProgress;

export interface StreakOptions {
  maxDays: number;
}

/** PianoCore-side helpers we delegate to. Pulled in via deps so the
 *  module isn't directly coupled to @piano/core's import surface. */
export interface PracticeProgressCoreRef {
  migrateAndDefaultProgress: (raw: unknown) => PracticeProgressData;
  getSongProgress: (progress: PracticeProgressData, songId: string) => SongProgressData;
  /** Daily-streak reducer — mutates progress in place. */
  recordPracticeDay: (
    progress: PracticeProgressData,
    todayKey: string,
    opts: StreakOptions
  ) => void;
  /** Format a Date as the canonical 'YYYY-MM-DD' streak-key. */
  formatDateKey: (d: Date) => string;
  /** Join two progress documents; neither side's stars or stamps are lost. */
  mergeProgress: (local: unknown, other: unknown) => PracticeProgressData;
}

/** Storage adapter — same shape as `prefs-storage.createJSONStore`. */
export interface PracticeProgressStorage {
  loadJSON<T>(key: string, fallback: T): T;
  saveJSON(key: string, val: unknown): void;
}

/** Practice ref — only `.progress` is read/written. */
export interface PracticeProgressRef {
  progress: PracticeProgressData | null;
}

export interface PracticeProgressDeps {
  storage: PracticeProgressStorage;
  core: PracticeProgressCoreRef;
  practice: PracticeProgressRef;
  /** Override the storage key (default 'pianoViz_practice_v1'). */
  storageKey?: string;
  /** Override the streak options (default `{ maxDays: 60 }`). */
  streakOptions?: StreakOptions;
  /** Time source — defaults to `new Date()`. Tests inject a fixed
   *  date to drive the streak math deterministically. */
  now?: () => Date;
}

export interface PracticeProgress {
  /** Read + migrate. Returns the populated PracticeProgress. */
  load(): PracticeProgressData;
  /** Write practice.progress back. */
  save(): void;
  /** Get the per-song slice. Caller must have loaded first. */
  songProg(songId: string): SongProgressData;
  /** Run the daily-streak reducer + persist. No-op when progress
   *  hasn't been loaded. */
  recordPracticeDay(): void;
  /** Take in what another tab has saved, in place. Returns whether there was
   *  anything. Not during a section: the practice loop holds on to its song's
   *  record, and this replaces the records. */
  adoptOtherTab(): boolean;
}

const DEFAULT_STORAGE_KEY = 'pianoViz_practice_v1';
const DEFAULT_STREAK_OPTIONS: StreakOptions = { maxDays: 60 };

export function createPracticeProgress(deps: PracticeProgressDeps): PracticeProgress {
  const key = deps.storageKey ?? DEFAULT_STORAGE_KEY;
  const streakOpts = deps.streakOptions ?? DEFAULT_STREAK_OPTIONS;
  const now = deps.now ?? (() => new Date());

  /** The stored document as this tab last read or wrote it. Anything else in
   *  storage was written by another tab. */
  let known: string | null = null;
  /** Another tab's records went into storage but not yet into this tab. */
  let behind = false;

  function load(): PracticeProgressData {
    const stored = deps.storage.loadJSON<unknown>(key, null);
    known = JSON.stringify(stored);
    behind = false;
    return deps.core.migrateAndDefaultProgress(stored);
  }

  /** Practice minutes stay this tab's own. Cloud sync credits every minute that
   *  appears here to this device, and the other tab has credited its own. */
  function join(live: PracticeProgressData, stored: unknown): PracticeProgressData {
    const merged = deps.core.mergeProgress(live, stored);
    // Plain objects: the merge builds null-prototype maps.
    return JSON.parse(
      JSON.stringify({ ...merged, minutesByDay: live.minutesByDay })
    ) as PracticeProgressData;
  }

  function save(): void {
    const live = deps.practice.progress;
    const stored = deps.storage.loadJSON<unknown>(key, null);
    // `known` is null only before the first load: nothing to compare with yet.
    if (live && stored && known !== null && JSON.stringify(stored) !== known) behind = true;
    // The records in use are left alone here; adoptOtherTab() brings them up to
    // date once no section is running.
    const out = live && stored && behind ? join(live, stored) : live;
    deps.storage.saveJSON(key, out);
    known = JSON.stringify(out);
  }

  function adoptOtherTab(): boolean {
    const live = deps.practice.progress as unknown as Record<string, unknown> | null;
    const stored = deps.storage.loadJSON<unknown>(key, null);
    if (!live || !stored) return false;
    const text = JSON.stringify(stored);
    if (text === known && !behind) return false;
    const merged = join(live as unknown as PracticeProgressData, stored);
    for (const k of Object.keys(live)) delete live[k];
    Object.assign(live, merged);
    known = text;
    behind = false;
    return true;
  }

  function songProg(songId: string): SongProgressData {
    // Caller invariant: load() has run + progress is non-null.
    // We don't fall back here because returning a fresh object
    // would silently lose mutations (the practice tick writes
    // through this).
    return deps.core.getSongProgress(deps.practice.progress as PracticeProgressData, songId);
  }

  function recordPracticeDay(): void {
    if (!deps.practice.progress) return;
    deps.core.recordPracticeDay(deps.practice.progress, deps.core.formatDateKey(now()), streakOpts);
    save();
  }

  return { load, save, songProg, recordPracticeDay, adoptOtherTab };
}
