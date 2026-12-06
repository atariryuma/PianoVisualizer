// OSMD shell — Phase 0d batch 103.
//
// Bundles the OSMD instance + score-loader + cursor + osmdAdapter into
// one factory. Owns the mutable `osmd` ref so the shell doesn't have to.

import { getLoadedOsmd, loadOsmd } from './vendor-lazy';
import * as PianoCore from '@piano/core';
import * as OsmdInit from '../score/osmd-init';
import * as NoteExtractor from '../score/note-extractor';
import * as PlaybackOrder from '../practice/playback-order';
import * as ScoreLoader from '../score/score-loader';
import * as OsmdCursor from '../score/osmd-cursor';
import * as OsmdAdapterMod from '../score/osmd-adapter';

export interface ShellOsmdDeps {
  /** Live song ref — `mxlUrl` mutated by `osmdAdapter.load(url)`. */
  getCurrentSong: () => any;
  /** Container for the OSMD <svg> render. */
  osmdContainer: HTMLElement;
  /** Score-load logging gate (REMOTE_LOG_ENABLED). */
  remoteLogEnabled: boolean;
  remoteLog: (msg: string | object) => void;
  /** From PianoCore — re-exposed for the score-loader deps. */
  buildSectionsFromDefs: any;
}

export interface ShellOsmd {
  /** Read-only accessor; mutated internally by initOsmd / score-loader load. */
  getOsmd: () => any;
  /** SelectSong calls `setOsmd(null)` to invalidate the instance so the next
   *  loadCurrentScore() rebuilds it. */
  setOsmd: (osmd: any) => void;
  initOsmd: () => Promise<any>;
  /** Score loader entry. Throws on partial-fail (empty Sheet etc.). */
  loadCurrentScore: () => Promise<void>;
  /** OSMD cursor object — passed to start-practice-section deps.
   *  Auto-scrolls via OSMD's `cursor.update()` (cursorOptions.follow:
   *  true set in osmd-init.ts). */
  cursor: ReturnType<typeof OsmdCursor.createOsmdCursor>;
  /** OsmdAdapter typed-boundary. */
  osmdAdapter: import('@piano/core').OsmdAdapter;
  /** Shell shim around NoteExtractor — needed by start-practice-section deps. */
  extractNotesFromOsmd: (xmlMeasureTiming: any, scoreTiming: any) => any;
  /** PlaybackOrder + measure-timing exposes — needed by start-practice-section.
   *  partIndex 省略時は練習パート（getPracticePartIndex）で解決する。 */
  fetchPlaybackOrder: (forSong?: any, partIndex?: number) => Promise<any>;
  expandNotesByPlaybackOrder: (
    baseNotes: any,
    order: any,
    measures: any,
    sourceMeasureStartSec?: number[]
  ) => any;
}

export function createShellOsmd(deps: ShellOsmdDeps): ShellOsmd {
  let osmd: any = null;

  const _osmdInit = OsmdInit.createOsmdInit({
    // Loaded on first score open, not at boot (see vendor-lazy.ts).
    opensheetmusicdisplay: undefined,
    loadLib: loadOsmd,
    getCurrentSong: deps.getCurrentSong,
  });
  const initOsmd = async (): Promise<any> => {
    osmd = await _osmdInit.initOsmd();
    return osmd;
  };

  const extractNotesFromOsmd = (xmlMeasureTiming: any, scoreTiming: any) =>
    NoteExtractor.extractNotesFromOsmd(osmd, {
      xmlMeasureTiming,
      scoreTiming,
      collectDiag: deps.remoteLogEnabled,
    });

  // 練習パート（ピアノ）の XML パート index。OSMD の Instruments は
  // part-list 順なので、pickPracticeStaffPlan の practiceInstrumentIdx が
  // そのまま XML の part index に対応する。判別不能（単一パート等）や
  // OSMD 未初期化時は 0（先頭パート = 従来挙動）。
  const getPracticePartIndex = (): number => {
    const plan = NoteExtractor.pickPracticeStaffPlan(osmd?.Sheet?.Instruments ?? []);
    return plan.practiceInstrumentIdx ?? 0;
  };

  const _playbackOrder = PlaybackOrder.createPlaybackOrder({
    fns: {
      parsePlaybackOrderFromXml: PianoCore.parsePlaybackOrderFromXml,
      // PianoCore's signature is generically narrower than PlaybackOrder's
      // expected `unknown[]`; cast at the boundary.
      expandNotesByPlaybackOrder: PianoCore.expandNotesByPlaybackOrder as never,
      expandedMeasureStartSec: PianoCore.expandedMeasureStartSec as never,
    },
    fetch: (...args: Parameters<typeof fetch>) => fetch(...args),
  });
  const fetchPlaybackOrder = async (forSong?: any, partIndex?: number) =>
    _playbackOrder.fetchPlaybackOrder(
      forSong || deps.getCurrentSong(),
      partIndex ?? getPracticePartIndex()
    );
  const expandNotesByPlaybackOrder = (
    baseNotes: any,
    order: any,
    measures: any,
    sourceMeasureStartSec?: number[],
    sourceMeasureDurSec?: number[]
  ) =>
    _playbackOrder.expandNotesByPlaybackOrder(
      baseNotes,
      order,
      measures,
      sourceMeasureStartSec,
      sourceMeasureDurSec
    );
  const expandedMeasureStartSec = (
    order: any,
    measures: any,
    sourceMeasureStartSec?: number[],
    sourceMeasureDurSec?: number[]
  ) =>
    _playbackOrder.expandedMeasureStartSec(
      order,
      measures,
      sourceMeasureStartSec,
      sourceMeasureDurSec
    );

  // @piano/core/library/diag-load. The shim threads the shell remoteLog.
  const dumpLoadDiagnostics = (p: any) => PianoCore.dumpLoadDiagnostics(p, deps.remoteLog);

  const _scoreLoader = ScoreLoader.createScoreLoader({
    getCurrentSong: deps.getCurrentSong,
    initOsmd,
    getOsmd: () => osmd,
    parseScoreTimingFromXml: PianoCore.parseScoreTimingFromXml,
    buildMeasureTimingFromXml: PianoCore.buildMeasureTimingFromXml,
    extractNotesFromOsmd,
    getPracticePartIndex,
    fetchPlaybackOrder: fetchPlaybackOrder,
    // The playback-order module returns `unknown[]`; typing it through to the
    // section note is its own pass.
    expandNotesByPlaybackOrder: expandNotesByPlaybackOrder as any,
    expandedMeasureStartSec: expandedMeasureStartSec,
    buildSectionsFromDefs: deps.buildSectionsFromDefs,
    dumpLoadDiagnostics,
    remoteLogEnabled: deps.remoteLogEnabled,
  });

  // setCursorToNote pulls `MusicPartManagerIterator` + `Fraction` off
  // the imported OSMD namespace to drive the cursor by sheet timestamp
  // (the musicxml-player pattern); cursor.update() then auto-scrolls
  // via OSMD's scrollIntoView (cursorOptions.follow: true in osmd-init.ts).
  const _osmdCursor = OsmdCursor.createOsmdCursor({
    getOsmd: () => osmd,
    // The cursor only runs once a score is rendered, i.e. after loadOsmd().
    getLib: () => getLoadedOsmd() as unknown as OsmdCursor.OsmdLibRef | null,
    // 診断ログ + 強制レイアウトは remote-log 有効時のみ（本番/ネイティブは無効）。
    diagEnabled: deps.remoteLogEnabled,
  });

  const osmdAdapter = OsmdAdapterMod.createOsmdAdapter({
    getOsmd: () => osmd,
    getCurrentSong: deps.getCurrentSong,
    initOsmd,
    extractNotesFromOsmd,
    cursor: _osmdCursor,
  });

  return {
    getOsmd: () => osmd,
    setOsmd: (next: any) => {
      osmd = next;
    },
    initOsmd,
    loadCurrentScore: () => _scoreLoader.loadCurrentScore(),
    cursor: _osmdCursor,
    osmdAdapter,
    extractNotesFromOsmd,
    fetchPlaybackOrder,
    expandNotesByPlaybackOrder,
  };
}
