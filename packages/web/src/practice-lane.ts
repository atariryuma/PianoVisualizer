// Practice lane — falling-notes renderer + per-frame OSMD cursor sync.
// Phase 0d batch 15 extraction from legacy-app.js.
//
// Per-frame work (called from the render-loop's late phase whenever
// practice.enabled):
//
//   1. OSMD cursor sync — sit OSMD's iterator on the note we're
//      currently working on. Uses (measureIdx, inBarQuarters) so the
//      iterator walks natively (no shadow timeline). Mode rules:
//        - rhythm/listen: latest note whose timeMs ≤ real elapsed
//        - guided:        practice.currentNoteIdx (kept in sync by
//                         the practice tick as the kid resolves notes)
//      Between two consecutive notes the cursor stays on the earlier
//      one — synthetic rest-step movement would visibly drift on
//      multi-voice scores where intermediate steps aren't uniform.
//
//   2. Lane region calculation — when the OSMD score is visible and
//      we're in phone-landscape mode, the lane shifts right of the
//      score (split-pane). Otherwise the lane occupies the full width
//      below the score.
//
//   3. View object population — `_laneView` / `_laneTiming` /
//      `_laneOpts` are persistent objects (declared once, mutated per
//      frame). This keeps JIT hidden classes stable + avoids GC churn
//      at 60fps. The lane drawer mutates `laneDrawFromIdx` in place —
//      we copy it back to practice.* at the end of the frame.
//
//   4. PianoCore.drawPracticeLane delegation.
//
// i18n: label strings (laneLeft / laneRight / countInGo) are pulled
// from `t()` once at boot + on every `langchange` event via
// `setLabels()` — the per-frame draw doesn't pay for translator calls.

// The judgement shapes are IMPORTED, not re-declared structurally: this module
// forwards them verbatim into `drawPracticeLane`, so a renamed boundary field
// has to fail here rather than silently mis-draw the window the scoring uses.
import type { JudgeErrorRing, JudgeProfile, JudgeTally } from '@piano/core';

/** Gap between the top bar's bottom edge and the centre of the hand labels
 *  (the chips are 20 px tall). */
const HAND_LABEL_CLEARANCE_PX = 18;

/** Practice slice the lane reads + writes. */
export interface PracticeLanePracticeRef {
  enabled: boolean;
  mode: string;
  sectionNotes: Array<{
    timeMs: number;
    midi: number;
    measureIdx?: number;
    inBarQuarters?: number;
    hit?: boolean;
    missed?: boolean;
    _filtered?: boolean;
  }>;
  currentNoteIdx: number;
  sectionIdx: number;
  handRanges?: { lhMin: number; lhMax: number; rhMin: number; rhMax: number };
  laneDrawFromIdx?: number;
  _cursorScanIdx?: number;
  _lastCursorNoteIdx?: number;
  /** Live section combo — rhythm mode shows the combo counter in the lane. */
  sectionCombo?: number;
  /** Live judgement counts. Passed straight to the lane each frame — same
   *  object, so no per-frame allocation. */
  judge: JudgeTally;
  /** Recent signed offsets for the hit-error bar. Same object every frame. */
  judgeErrors: JudgeErrorRing;
}

/** Game-state slice — only `useSynesthesiaMode` is read. */
export interface PracticeLaneStateRef {
  useSynesthesiaMode: boolean;
}

/** Cached OSMD bounding rect — refreshed by the shell's syncLayout +
 *  ResizeObserver. The lane reads it without forcing a layout via
 *  getBoundingClientRect() each frame. */
export interface PracticeLaneOsmdRect {
  right: number;
  bottom: number;
  top: number;
  height: number;
}

/** Live layout snapshot the lane reads each frame. */
export interface PracticeLaneLayout {
  W: number;
  H: number;
  kbHeight: number;
  kbSafeBottom: number;
  safeRight: number;
  /** Bottom edge of the top bar / ⚙🏠 cluster in CSS px (0 = unknown). */
  topClusterBottom: number;
  currentLayoutMode: string;
  cachedOsmdRect: PracticeLaneOsmdRect;
}

/** Current-song slice — only `sections[idx].isBoss` is read. */
export interface PracticeLaneSong {
  sections: Array<{ isBoss?: boolean }>;
}

/** OSMD adapter slice — only `cursorTo` is called. */
export interface PracticeLaneOsmdAdapter {
  cursorTo(measureIdx: number, inBarQuarters: number): void;
}

/** PianoCore.drawPracticeLane forwarder. The inner shapes are defined
 *  in @piano/core (LaneViewState / LaneTimings / LaneDrawOptions);
 *  we accept anything assignable to those via `any` so callers can
 *  pass the live PianoCore.drawPracticeLane reference without a cast.
 *  The internal call passes our own typed objects, so this stays safe
 *  in practice. */

export type DrawPracticeLaneFn = (
  ctx: CanvasRenderingContext2D,
  view: any,
  timing: any,
  opts: any
) => void;

export interface PracticeLaneDeps {
  ctx: CanvasRenderingContext2D;
  practice: PracticeLanePracticeRef;
  state: PracticeLaneStateRef;
  midiInput: { enabled: boolean };
  /** Live layout snapshot — re-read each frame. */
  getLayout(): PracticeLayoutAndDom;
  /** Live current song accessor. */
  getCurrentSong(): PracticeLaneSong | null;
  /** OSMD adapter — `cursorTo()` advances the cursor; OSMD's own
   *  `cursor.update()` (cursorOptions.follow: true) handles scroll. */
  osmdAdapter: PracticeLaneOsmdAdapter;
  /** Practice clocks. */
  practiceElapsedMs(): number;
  practiceRealElapsedMs(): number;
  /** Color + label helpers. */
  noteThemeColor: (midi: number) => string;
  midiToPitchName: (midi: number) => string;
  noteColors: Record<string, string>;
  noteNames: readonly string[];
  /** Layout constants (CONFIG-derived). */
  laneLookaheadMs: number;
  /** PERF_PROFILE.shadowBlur — low-tier iPads skip the tile glow. */
  useShadow: boolean;
  /** Live render-quality hints, read every frame. `useShadow` above is the
   *  value at construction; the adaptive quality level changes mid-session, and
   *  a lane that kept its 25 shadowed tiles after the governor stepped down was
   *  the one consumer the step never reached. Omitted = the static values. */
  getUseShadow?: () => boolean;
  getFlatFills?: () => boolean;
  countInMs: number;
  /** Judgement windows in force, read fresh each frame — the drawn bands are
   *  the game's promise about when a press counts, and they move with both the
   *  input path and the strictness setting (@piano/core JudgeProfile). A
   *  keyboard can be hot-plugged mid-section, so this must not be captured. */
  getJudgeProfile: () => JudgeProfile;
  /** PianoCore.drawPracticeLane. */
  drawPracticeLane: DrawPracticeLaneFn;
  /** Initial i18n labels. Refresh via setLabels(). */
  laneLabelL: string;
  laneLabelR: string;
  countInGoLabel: string;
}

/** Layout snapshot + the OSMD container element (for visibility check).
 *  Bundled into one object so the deps `getLayout` returns one shape. */
export interface PracticeLayoutAndDom extends PracticeLaneLayout {
  osmdContainerVisible: boolean;
}

export interface PracticeLane {
  /** Per-frame draw. Called from the render-loop's late phase. */
  draw(timeMs: number): void;
  /** Refresh i18n labels — called on langchange. */
  setLabels(labels: { laneLabelL: string; laneLabelR: string; countInGoLabel: string }): void;
  /** Refresh tempo-derived timings — called by recomputePracticeTimings
   *  at section start so the first frame's countdown + descent rate
   *  match the new section's tempo. countInBeats / countInClickMs /
   *  countInGoMs はカウントダウン数字を可聴クリック列（GO 逆向き配置）
   *  に一致させる追加情報 — 省略時は旧挙動（4 分割・GO=countInMs）。 */
  setTimings(timings: {
    laneLookaheadMs: number;
    countInMs: number;
    countInBeats?: number;
    countInClickMs?: number;
    countInGoMs?: number;
  }): void;
  /** セクション開始時に小節線/拍線グリッド（buildLaneBeatGrid — countIn
   *  アンカー + テンポ scale 済み）を差し替える。null = 線なし。 */
  setBeatGrid(events: ReadonlyArray<{ timeMs: number; accent: boolean }> | null): void;
}

export function createPracticeLane(deps: PracticeLaneDeps): PracticeLane {
  // Honour the synesthesia toggle: when off, fall back to the active
  // theme's cyclic palette so the lane tiles match the keyboard's
  // resting colors (rainbow lane while synesthesia is OFF was a leak
  // from before).
  const noteRestingColor = (m: number): string => {
    if (deps.state.useSynesthesiaMode) {
      return deps.noteColors[deps.noteNames[m % 12]] || '#fff';
    }
    return deps.noteThemeColor(m);
  };

  // Persistent _laneView reference — drawPracticeLane mutates
  // laneDrawFromIdx in place each frame; the legacy code re-uses one
  // object instead of re-allocating. sectionNotes / handRanges start
  // null and get populated at section build.
  const laneView = {
    enabled: true,
    sectionNotes: [] as PracticeLanePracticeRef['sectionNotes'],
    handRanges: { lhMin: 48, lhMax: 60, rhMin: 60, rhMax: 72 },
    laneDrawFromIdx: 0,
    currentNoteIdx: 0,
    isBoss: false,
  };
  const laneTiming = { elapsedMs: 0, realElapsedMs: 0, nowMs: 0 };
  const laneOpts = {
    screenW: 0,
    screenH: 0,
    osmdVisible: false,
    laneTopOverride: undefined as number | undefined,
    handLabelMinY: 0,
    kbReserve: 0,
    laneLookaheadMs: deps.laneLookaheadMs,
    countInMs: deps.countInMs,
    // クリック列情報の初期値（旧挙動と同値）。セクション開始時に
    // setTimings が実際の拍子・弱起アンカーで上書きする。
    countInBeats: 4,
    countInClickMs: deps.countInMs / 4,
    countInGoMs: deps.countInMs,
    // 判定帯 / 誤差バーは毎フレーム上書きする（入力パス・設定で変わる）。
    // 初期値も実物を入れる — ダミーの 0 幅プロファイルは「1フレーム目だけ
    // 判定帯が消える」を許してしまう。
    judgeProfile: deps.getJudgeProfile(),
    errorRing: null as JudgeErrorRing | null,
    laneLabelL: deps.laneLabelL,
    laneLabelR: deps.laneLabelR,
    countInGoLabel: deps.countInGoLabel,
    midiToPitchName: deps.midiToPitchName,
    noteRestingColor,
    useShadow: deps.useShadow,
    flatFills: false,
    beatGrid: null as ReadonlyArray<{ timeMs: number; accent: boolean }> | null,
    sectionCombo: 0,
    judge: null as JudgeTally | null,
  };

  function setLabels(labels: {
    laneLabelL: string;
    laneLabelR: string;
    countInGoLabel: string;
  }): void {
    laneOpts.laneLabelL = labels.laneLabelL;
    laneOpts.laneLabelR = labels.laneLabelR;
    laneOpts.countInGoLabel = labels.countInGoLabel;
  }

  function setTimings(timings: {
    laneLookaheadMs: number;
    countInMs: number;
    countInBeats?: number;
    countInClickMs?: number;
    countInGoMs?: number;
  }): void {
    laneOpts.laneLookaheadMs = timings.laneLookaheadMs;
    laneOpts.countInMs = timings.countInMs;
    // クリック列情報 — 省略時は旧挙動（countInMs を 4 等分・GO=countInMs）
    // に落とすことで、旧シグネチャの呼び出しでも表示が壊れない。
    const beats = timings.countInBeats && timings.countInBeats > 0 ? timings.countInBeats : 4;
    laneOpts.countInBeats = beats;
    laneOpts.countInClickMs =
      timings.countInClickMs && timings.countInClickMs > 0
        ? timings.countInClickMs
        : timings.countInMs / beats;
    laneOpts.countInGoMs = timings.countInGoMs ?? timings.countInMs;
  }

  function setBeatGrid(events: ReadonlyArray<{ timeMs: number; accent: boolean }> | null): void {
    laneOpts.beatGrid = events;
  }

  function draw(timeMs: number): void {
    if (!deps.practice.enabled) return;
    const layout = deps.getLayout();
    const osmdVisible = layout.osmdContainerVisible;
    // In practice the virtual keyboard is always drawn (it carries the
    // ▼ next-key hint), so the lane must always reserve the keyboard's
    // bottom strip regardless of midiInput.enabled. Without this the
    // mic-only-practice lane drew over the bottom of the keyboard.
    const kbReserve = layout.kbHeight + layout.kbSafeBottom + 16;

    // === Per-frame cursor sync ===
    if (osmdVisible && deps.practice.sectionNotes.length > 0) {
      const notes = deps.practice.sectionNotes;
      let targetIdx: number;
      if (deps.practice.mode === 'guided') {
        targetIdx = Math.min(deps.practice.currentNoteIdx | 0, notes.length - 1);
      } else {
        const elapsed = deps.practiceRealElapsedMs();
        let pIdx = (deps.practice._cursorScanIdx ?? 0) | 0;
        if (pIdx >= notes.length || notes[pIdx].timeMs > elapsed) pIdx = 0;
        while (pIdx + 1 < notes.length && notes[pIdx + 1].timeMs <= elapsed) pIdx++;
        deps.practice._cursorScanIdx = pIdx;
        targetIdx = pIdx;
      }
      if (targetIdx !== deps.practice._lastCursorNoteIdx) {
        const note = notes[targetIdx];
        // [v5 — 2026-05-10] CATCHUP diagnostic. When the rAF render
        // loop pauses (tab backgrounded, GC stall, long task on main
        // thread) Tone's Transport keeps playing on the audio thread.
        // On rAF resume `practiceRealElapsedMs()` jumps forward and the
        // scanner walks targetIdx by multiple notes in a single tick.
        // Logging jumps > 5 lets us correlate user-reported drift with
        // actual rAF pauses in production (search console for the
        // [CURSOR-CATCHUP] prefix).
        const prevIdx = deps.practice._lastCursorNoteIdx ?? -1;
        const jump = targetIdx - prevIdx;
        if (prevIdx >= 0 && jump > 5) {
          console.log(
            `[CURSOR-CATCHUP] jumped ${prevIdx}→${targetIdx} (${jump} notes) — likely rAF pause + Transport caught up`
          );
        }
        if (note && note.measureIdx !== undefined && note.inBarQuarters !== undefined) {
          // cursorTo seeds the iterator from sheet timestamp + calls
          // cursor.update(); the visual scroll is handled by
          // osmd-cursor.ts/ensureCursorVisible (system-boundary fire).
          deps.osmdAdapter.cursorTo(note.measureIdx, note.inBarQuarters);
        }
        deps.practice._lastCursorNoteIdx = targetIdx;
      }
    }

    // === Lane region ===
    let laneLeft = 0;
    let laneWidth = layout.W;
    let laneTopOverride: number | undefined;
    if (osmdVisible && layout.cachedOsmdRect.height > 0) {
      if (layout.currentLayoutMode === 'phone-landscape') {
        laneLeft = Math.round(layout.cachedOsmdRect.right + 8);
        // Subtract safeRight so notes near the right edge don't fall
        // into the home-indicator / notch zone on iPhones held landscape.
        laneWidth = Math.max(160, layout.W - laneLeft - 4 - layout.safeRight);
        laneTopOverride = Math.round(layout.cachedOsmdRect.top);
      } else {
        laneTopOverride = Math.round(layout.cachedOsmdRect.bottom + 12);
      }
    }

    // === View / timing / opts population ===
    laneView.sectionNotes = deps.practice.sectionNotes;
    if (deps.practice.handRanges) laneView.handRanges = deps.practice.handRanges;
    laneView.laneDrawFromIdx = deps.practice.laneDrawFromIdx ?? 0;
    laneView.currentNoteIdx = deps.practice.currentNoteIdx;
    const currentSong = deps.getCurrentSong();
    laneView.isBoss = !!currentSong?.sections[deps.practice.sectionIdx]?.isBoss;
    laneTiming.elapsedMs = deps.practiceElapsedMs();
    laneTiming.realElapsedMs = deps.practiceRealElapsedMs();
    laneTiming.nowMs = timeMs;
    laneOpts.screenW = laneWidth;
    laneOpts.screenH = layout.H;
    laneOpts.osmdVisible = osmdVisible;
    laneOpts.laneTopOverride = laneTopOverride;
    laneOpts.handLabelMinY = layout.topClusterBottom + HAND_LABEL_CLEARANCE_PX;
    laneOpts.kbReserve = kbReserve;
    // ライブコンボ + 判定パネルは rhythm のみ（guided はタイミングを採点
    // しないので判定内訳が意味を持たず、listen は視聴）。
    const isRhythm = deps.practice.mode === 'rhythm';
    laneOpts.sectionCombo = isRhythm ? (deps.practice.sectionCombo ?? 0) : 0;
    laneOpts.judge = isRhythm ? deps.practice.judge : null;
    // 判定帯 = 現在有効な窓。マイク→MIDI のホットプラグでも設定変更でも追従。
    laneOpts.judgeProfile = deps.getJudgeProfile();
    if (deps.getUseShadow) laneOpts.useShadow = deps.getUseShadow();
    if (deps.getFlatFills) laneOpts.flatFills = deps.getFlatFills();
    // 誤差バーは rhythm のみ（guided はタイミングを採点しないので分布が無い）。
    laneOpts.errorRing = isRhythm ? deps.practice.judgeErrors : null;

    // === Draw + cursor amortization writeback ===
    const translated = laneLeft !== 0;
    if (translated) {
      deps.ctx.save();
      deps.ctx.translate(laneLeft, 0);
    }
    deps.drawPracticeLane(deps.ctx, laneView, laneTiming, laneOpts);
    if (translated) deps.ctx.restore();
    deps.practice.laneDrawFromIdx = laneView.laneDrawFromIdx;
  }

  return { draw, setLabels, setTimings, setBeatGrid };
}
