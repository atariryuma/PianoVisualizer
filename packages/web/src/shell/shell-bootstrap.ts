// Bootstrap shell — Phase 0e (legacy-app.js retirement).
//
// Wires the foundational state (RemoteLog / CONFIG / DOM / ctx / state /
// sessionRing / prefs / modalFocus), the forward-decl placeholders
// + ESC modal router, the 17 shell-* factory call sites in the
// correct dependency order, and the post-create init (initial
// practice progress + ▶ Start button).

import * as Tone from 'tone';
import * as PianoCore from '@piano/core';
import * as RemoteLog from '../dev/remote-log';
import * as PianoConfig from './piano-config';
import * as DomBag from './dom-bag';
import * as GameStateInit from '../game/game-state-init';
import * as PrefsStorage from './prefs-storage';
import * as ProgressBackup from '../sync/progress-backup';
import { followOtherTabs } from '../practice/other-tab';
import * as CloudSync from '../sync/cloud-sync';
import * as CloudSyncUi from '../sync/cloud-sync-ui';
import * as LibrarySync from '../sync/library-sync';
import * as CloudProviderGoogle from '../sync/cloud-provider-google';
import * as PracticeStateInit from '../practice/practice-state-init';
import * as ModalFocus from '../ui/modal-focus';
import * as PianoWakeLock from '../ui/wakelock';
import * as CoreOpts from './core-opts';
import * as AudioScheduler from '../audio/audio-scheduler';
import * as BuiltInSongs from '../score/built-in-songs';
import * as RenderFrame from '../render/render-frame';
import * as AudioInit from '../audio/audio-init';
import * as ShellHelpers from './shell-helpers';
import * as ShellAudio from './shell-audio';
import * as ShellViewport from './shell-viewport';
import * as ShellI18n from './shell-i18n';
import * as ShellEffects from './shell-effects';
import * as ShellGameUpdate from './shell-game-update';
import * as ShellRenderLoop from './shell-render-loop';
import * as ShellSessionState from './shell-session-state';
import * as ShellUserLibrary from './shell-user-library';
import * as ShellOsmd from './shell-osmd';
import * as ShellPractice from './shell-practice';
import * as ShellMidi from './shell-midi';
import * as ShellSettings from './shell-settings';
import * as LatencyCalibration from '../audio/latency-calibration';
import * as FreeplayMoments from '../game/freeplay-moments';
import * as ShellMidiHandlers from './shell-midi-handlers';
import * as ShellPracticeLane from './shell-practice-lane';
import * as ShellAddSong from './shell-add-song';
import * as ShellUi from './shell-ui';
import * as ShellDevMode from './shell-dev-mode';

declare const __APP_VERSION__: string | undefined;
declare const __BUILD_DATE__: string | undefined;

export function boot(): void {
  const _remoteLog = RemoteLog.createRemoteLog();
  const REMOTE_LOG_ENABLED = _remoteLog.enabled;
  const remoteLog = (msg: string | object): void => _remoteLog.send(msg);
  RemoteLog.installConsoleForwarding(_remoteLog);

  console.log('App Started: Piano Visualizer');

  const CONFIG = PianoConfig.createPianoConfig();
  const DOM = DomBag.createDomBag(document).bag;
  const ctx = DOM.canvas.getContext('2d') as CanvasRenderingContext2D;
  const state = GameStateInit.createInitialGameState();

  // Session-confidence ring buffer — pre-allocated, zero-alloc at runtime.
  const SESSION_RING_CAP = 100;
  const sessionRing = Array.from({ length: SESSION_RING_CAP }, () => ({
    timeMs: 0,
    isPiano: false,
  }));

  // ── Audio shell — moved to packages/web/src/shell/shell-audio.ts (batch 104).
  const _audio = ShellAudio.createShellAudio({
    state,
    config: CONFIG,
    micMeterEl: DOM.micMeter,
    remoteLogEnabled: REMOTE_LOG_ENABLED,
    getPractice: () => practice,
    getMidiInputEnabled: () => midiInput?.enabled ?? false,
    isMidiActive: () => _midi.isMidiActive(),
    getInputSourcePref: () => prefs.inputSource,
    initWebMIDI: () => initWebMIDI(),
    isAppleMobile: () => isAppleMobile(),
    refreshIntroHint: () => refreshIntroHint(),
    stopPracticeAudio: () => stopPracticeAudio(),
  });

  // ── Viewport — moved to packages/web/src/shell/shell-viewport.ts (batch 114).
  const _vp = ShellViewport.createShellViewport({
    canvas: DOM.canvas,
    ctx,
    state,
    pianoCore: PianoCore,
    practiceTopBarEl: DOM.practiceTopBar,
    osmdContainerEl: DOM.osmdContainer,
    dom: DomBag.pickDom(DOM, 'practiceTopBar', 'themeBar', 'osmdContainer'),
  });

  // ── Theme switching + persisted user preferences ──
  const prefs = PracticeStateInit.createInitialPrefs();
  const _prefsStore = PrefsStorage.createJSONStore();
  const { loadJSON, saveJSON } = _prefsStore;
  Object.assign(prefs, PrefsStorage.sanitizePrefs(loadJSON('pianoViz_prefs', {})));
  const savePrefs = (): void => {
    saveJSON('pianoViz_prefs', prefs);
  };

  // C1: surface "your records aren't being saved" instead of silently losing
  // stars/streaks. Fires once, from the first failed write (prefs OR practice
  // progress — both funnel through this store), or immediately at boot when
  // there's no backing storage at all (private mode). Gentle, no-shame copy.
  function showSaveWarning(): void {
    const el = DOM.saveWarning as HTMLElement | undefined;
    if (!el || !el.hidden) return; // missing, or already shown
    el.textContent = t('storageWarning');
    el.hidden = false;
  }
  _prefsStore.onSaveError(() => showSaveWarning());

  const modalFocus = ModalFocus.createModalFocus({
    document,
    requestAnimationFrame: (cb) => requestAnimationFrame(cb),
  });

  // Forward-decl placeholders — reassigned by createXxx wire-ups further
  // down. Avoids TDZ in ESC handler / langchange / settings-panel deps.
  // openSectionEditor: assigned from _addSong but never read; the user
  // path triggers via the section-editor modal's own button, not from
  // legacy/bootstrap code. Skipped here.
  const _voidStub = (): void => {};
  const _summaryStub = (_animate: boolean): void => {};
  let openSettings: () => void = _voidStub;
  let closeSettings: () => void = _voidStub;
  let refreshSettingsPanel: () => void = _voidStub;
  let closeSectionEditor: () => void = _voidStub;
  let openAddSongModal: () => void = _voidStub;
  let closeAddSongModal: () => void = _voidStub;
  let closeJournalModal: () => void = _voidStub;
  let closePianistEditor: () => void = _voidStub;
  let isPianistEditorOpen: () => boolean = () => false;
  let completePracticeSection: () => void = _voidStub;
  let renderResultCard: () => void = _voidStub;
  let showSessionSummary: () => void = _voidStub;
  let renderSessionSummaryText: (animate: boolean) => void = _summaryStub;
  // ESC modal router — higher priority = topmost-z modal.
  const _isOpen = (x: { modal?: { classList: DOMTokenList } } | null | undefined): boolean =>
    !!x?.modal?.classList.contains('visible');
  const _isVisible = (el: HTMLElement) => !!el?.classList.contains('visible');
  ModalFocus.createEscRouter({
    document,
    routes: [
      { priority: 50, isOpen: () => _isOpen(DOM_SECEDIT), close: () => closeSectionEditor() },
      { priority: 40, isOpen: () => _isVisible(DOM.settingsPanel), close: () => closeSettings() },
      { priority: 30, isOpen: () => _isOpen(DOM_ADDSONG), close: () => closeAddSongModal() },
      {
        priority: 28,
        isOpen: () => isPianistEditorOpen(),
        close: () => closePianistEditor(),
      },
      {
        priority: 25,
        isOpen: () => _isVisible(DOM.journalModal),
        close: () => closeJournalModal(),
      },
      {
        priority: 20,
        isOpen: () => _isVisible(DOM.sessionSummary),
        // Same as its Close button, which also resets the session.
        close: () => DOM.sumClose.click(),
      },
      {
        priority: 10,
        isOpen: () => _isVisible(DOM.sectionResult),
        // Same as its Quit button. Only hiding the card left the practice HUD
        // up with every button dead, and no way out but a reload.
        close: () => DOM.resQuit.click(),
      },
      {
        // a11y (G11): the song panel was the one aria-modal dialog with no
        // Escape route — a keyboard user could only leave via its Back button.
        // Escape now backs out to the title (same as Back).
        priority: 5,
        isOpen: () => _isVisible(DOM.songPanel),
        close: () => _ui.returnToTitle(),
      },
    ],
  }).install();

  // ── i18n + theme shell — moved to packages/web/src/shell/shell-i18n.ts (batch 115).
  const _i18n = ShellI18n.createShellI18n({
    document,
    prefs,
    state,
    config: CONFIG,
    dom: DOM,
    savePrefs,
    getSongs: () => SONGS,
    getCurrentSong: () => currentSong,
    getPractice: () => practice,
    refreshSettingsPanel: () => refreshSettingsPanel(),
    refreshLangCaches: () => _practice.refreshLangCaches(),
    renderSongPanel: () => renderSongPanel(),
    renderResultCard: () => renderResultCard(),
    renderSessionSummaryText: (a) => renderSessionSummaryText(a),
    // _ui は後段で初期化されるが、この thunk は langchange 発火時（boot 完了後）
    // にしか呼ばれないので TDZ にはならない。
    refreshTitleStrip: () => _ui.refreshJournal(),
  });
  const { t, stageLabel, applyTheme, setLang } = _i18n;
  // C1: if there's no backing storage at all (private mode), warn now that
  // records won't persist (t is defined here, after the i18n shell).
  if (!_prefsStore.isPersistent()) showSaveWarning();

  // ── Effects + bg-draw — moved to packages/web/src/shell/shell-effects.ts (batch 110).
  const _fx = ShellEffects.createShellEffects({
    pianoCore: PianoCore,
    ctx,
    state,
    config: CONFIG,
    perfTier: _vp.perfTier,
    getScreen: _vp.getScreen,
    getBgStars: _vp.getBgStars,
    getPractice: () => practice,
  });
  const {
    particles,
    ripples,
    Particle,
    Ripple,
    getNoteColor,
    spawnBurst,
    spawnStream,
    effectGlowPulse,
    effectStarShower,
    effectFlowerBurst,
    effectGoldenBurst,
    triggerEffect,
    drawBgStars,
    drawAurora,
    drawGroundFlowers,
  } = _fx;

  // Expanding-ring pulse at a point — the practice per-note "pop" (clean hit)
  // and the length-OK cue. Bounded so a fast passage can't chain rings and
  // saturate the ripple pool.
  const spawnRipple = (x: number, y: number, color: string, radius: number): void => {
    if (ripples.length > 24) return;
    ripples.push(new Ripple(x, y, color, radius));
  };

  // ── フリープレイの一期一会演出 (2026-07-19) — 音域更新 / 静寂明けの
  //    一番星 / フレーズ内の大跳躍を、既存プリミティブの上乗せで祝う。
  const _freeplayMoments = FreeplayMoments.createFreeplayMoments({
    spawnBurst,
    spawnStream,
    ripples,
    Ripple,
    getBgStars: _vp.getBgStars,
    getScreen: _vp.getScreen,
  });

  // ── Per-frame reducers — moved to packages/web/src/shell/shell-game-update.ts (batch 105).
  const clamp01 = PianoCore.clamp01;
  const _coreOpts = CoreOpts.createCoreOpts({
    config: CONFIG,
    detectChord: PianoCore.detectChord,
  });
  const {
    qhOptsMidi: QH_OPTS_MIDI,
    psOpts: PS_OPTS,
    cwOpts: CW_OPTS,
    wufOpts: WUF_OPTS,
  } = _coreOpts;
  const DEFAULT_AUDIO_OFFSET_MS = CoreOpts.DEFAULT_AUDIO_OFFSET_MS;

  const _gameUpdate = ShellGameUpdate.createShellGameUpdate({
    state,
    config: CONFIG,
    dom: DOM,
    t,
    audio: _audio,
    coreOpts: _coreOpts,
    sessionRing,
    sessionRingCap: SESSION_RING_CAP,
    spawnBurst,
    effectGoldenBurst,
    effectStarShower,
    triggerEffect,
    stageLabel,
    remoteLogEnabled: REMOTE_LOG_ENABLED,
    remoteLog,
    getScreen: _vp.getScreen,
    getPractice: () => practice,
    isMidiActive: () => _midi.isMidiActive(),
  });
  const {
    updateQuestState,
    updateAGC,
    updateGameState,
    updateGameStateWithoutMic,
    updateDebugOverlay,
    getEnergy,
  } = _gameUpdate;

  // ── Main loop — moved to packages/web/src/shell/shell-render-loop.ts (batch 112).
  const _rl = ShellRenderLoop.createShellRenderLoop({
    ctx,
    state,
    config: CONFIG,
    dom: DOM,
    audio: _audio,
    pianoCore: PianoCore,
    particles,
    ripples,
    Particle,
    Ripple,
    drawBgStars,
    drawAurora,
    drawGroundFlowers,
    getNoteColor,
    spawnBurst,
    spawnStream,
    isFreeplayActive,
    isTitleVisible: () => DOM.startScreen.style.display !== 'none', // R2-5: タイトル前面時は描画のみスキップ（isFreeplayActive と同じ判定手段）
    freeplayMoments: _freeplayMoments,
    updateAGC,
    updateGameState,
    updateGameStateWithoutMic,
    updateQuestState,
    updatePlayTime,
    updateDebugOverlay,
    getEnergy,
    wufOpts: WUF_OPTS,
    remoteLogEnabled: REMOTE_LOG_ENABLED,
    getPractice: () => practice,
    getMidiInput: () => midiInput,
    isMidiActive: () => _midi.isMidiActive(),
    getMidiState: () => midiState,
    cwOpts: CW_OPTS,
    getUpdatePractice: () => updatePractice,
    getScreen: _vp.getScreen,
    getDrawMidiBeams: () => drawMidiBeams,
    getDrawMidiChordDisplay: () => drawMidiChordDisplay,
    getDrawMidiKeyboard: () => drawMidiKeyboard,
    getDrawPracticeLane: () => drawPracticeLane,
    getShowNoteDisplay: () => showNoteDisplay,
    hideIntroHint: () => hideIntroHint(),
    getTone: () => Tone,
  });
  const loop = _rl.loop;

  // True only when the canvas / HUD is the front-most surface.
  function isFreeplayActive(): boolean {
    return (
      state.running &&
      !practice.enabled &&
      DOM.startScreen.style.display === 'none' &&
      !DOM.songPanel.classList.contains('visible') &&
      !DOM.sessionSummary.classList.contains('visible') &&
      !DOM.sectionResult.classList.contains('visible')
    );
  }

  const formatTime = PianoCore.formatTime;
  // 秒が変わったときだけ DOM を書く（値は1回/秒しか変わらないのに毎フレーム
  // textContent 置換すると WebKit がレイアウト無効化する — iPad の無駄コスト）。
  let lastPlayTimeSec = -1;
  function updatePlayTime(timeMs: number): void {
    if (!DOM.playTime) return;
    const sec = Math.floor((timeMs - state.sessionStartTimeMs) / 1000);
    if (sec === lastPlayTimeSec) return;
    lastPlayTimeSec = sec;
    DOM.playTime.textContent = formatTime(timeMs - state.sessionStartTimeMs);
  }
  // ── Session summary + reset — moved to packages/web/src/shell/shell-session-state.ts (batch 111).
  const _sess = ShellSessionState.createShellSessionState({
    state,
    config: CONFIG,
    dom: DOM,
    t,
    remoteLog,
    particles,
    ripples,
    loadJSON,
    saveJSON,
    stageLabel,
    formatTime,
    setupHiDPICanvas: ShellHelpers.setupHiDPICanvas,
    sessionRing,
    sessionRingCap: SESSION_RING_CAP,
    questState: _gameUpdate.questState,
    encState: _gameUpdate.encState,
    getMidiState: () => midiState,
    invalidateFlowCache: () => _gameUpdate.invalidateFlowCache(),
    resetMidiDispatch: () => _midi.resetMidiDispatch(),
  });
  ({ renderSessionSummaryText, showSessionSummary } = _sess);
  const resetSession = (): void => {
    _sess.resetSession();
    // 一期一会の検出状態（自己最高音・記憶星カウント等）もセッション境界で白紙に。
    _freeplayMoments.reset();
  };

  // ── Practice mode catalog — built-in-songs.ts. User-imported scores merge in by id.
  // SONGS is the lazy-load song registry; per-record fields are populated
  // by _scoreLoader.loadCurrentScore() on demand, so the value type stays
  // loose (Record<string, any>) — see built-in-songs.ts for the shape.
  const SONGS = BuiltInSongs.createBuiltInSongs();
  let currentSong = SONGS.fur_elise;

  // ── User library — moved to packages/web/src/shell/shell-user-library.ts (batch 109).
  // Cloud sync is built at the end of boot; a library change before that (the
  // one-time id migration) is covered by the sync that boot itself starts.
  let noteLibraryChanged: () => void = () => undefined;
  const _lib = ShellUserLibrary.createShellUserLibrary({
    songs: SONGS,
    getPractice: () => practice,
    savePracticeProgress: () => savePracticeProgress(),
    onLibraryChanged: () => noteLibraryChanged(),
  });
  const {
    USER_DB_STORE,
    openUserDb,
    userDbAll,
    userDbPut,
    unzipMxlToXmlText,
    userSongStore: _userSongStore,
    removeUserSong,
    fetchLibrary,
    buildSectionsFromDefs,
  } = _lib;

  // ── OSMD shell — moved to packages/web/src/shell/shell-osmd.ts (batch 103).
  const _osmd = ShellOsmd.createShellOsmd({
    osmdContainer: DOM.osmdContainer,
    remoteLogEnabled: REMOTE_LOG_ENABLED,
    remoteLog,
    buildSectionsFromDefs,
    getCurrentSong: () => currentSong,
  });
  const { osmdAdapter, getOsmd } = _osmd;

  const requestWakeLock = PianoWakeLock.requestWakeLock;
  const releaseWakeLock = PianoWakeLock.releaseWakeLock;

  // ── Practice cluster — moved to packages/web/src/shell/shell-practice.ts (batch 107).
  const _practice = ShellPractice.createShellPractice({
    state,
    prefs,
    config: CONFIG,
    ctx,
    dom: DOM,
    t,
    spawnBurst,
    requestWakeLock,
    audioScheduler: AudioScheduler,
    prefsStore: _prefsStore,
    defaultAudioOffsetMs: DEFAULT_AUDIO_OFFSET_MS,
    remoteLogEnabled: REMOTE_LOG_ENABLED,
    remoteLog,
    Tone,
    osmdAdapter: _osmd.osmdAdapter,
    getOsmd,
    syncLayout: _vp.syncLayout,
    getScreen: _vp.getScreen,
    isMidiActive: () => _midi.isMidiActive(),
    getMidiState: () => midiState,
    getCurrentSong: () => currentSong,
    hideIntroHint: () => hideIntroHint(),
    setInputIndicator: () => _midi.setInputIndicator(),
    loadCurrentScore: () => _osmd.loadCurrentScore(),
    // `channel` keeps press and release verdicts from throttling each other.
    showHitChip: (kind, text, xPx, yPx, channel) => showHitChip(kind, text, xPx, yPx, channel),
    spawnRipple,
    spawnStream,
    // 練習ヒットの色 = フリープレイ/レーンタイルと同じ解決（共感覚 ON なら
    // 音名色、OFF ならテーマ色）— アプリ全体でノートの色言語を一本化する。
    noteColor: (midi: number) =>
      PianoCore.synColorFor(midi, {
        enabled: state.useSynesthesiaMode,
        noteNames: CONFIG.NOTE_NAMES,
        colorMap: CONFIG.NOTE_COLORS,
      }) ?? PianoCore.noteThemeColor(midi, CONFIG.THEMES[state.currentTheme]),
    getCompletePracticeSection: () => completePracticeSection,
    // ループ周回でも1周分の練習時間を記録する (P2-12 × P2-19)。関数宣言で
    // 巻き上げ — 実際の呼び出しはセクション完了時なので前方参照でも安全。
    recordPracticeMinutes: () => recordPracticeMinutesImpl(),
    // セクション開始時の明示ポーズラッチ回収。resume() は enabled=false
    // なら凍結を破棄するだけなのでクロックには触れない（practice-visibility）。
    // _midi は後方定義だが呼び出しはユーザー操作時なので TDZ 安全。
    clearPracticePause: () => _midi.resumePractice(),
  });
  const {
    practice,
    finalizeNoteHold,
    practiceElapsedMs,
    practiceRealElapsedMs,
    loadPracticeProgress,
    savePracticeProgress,
    songProg,
    recordPracticeDay,
    startPracticeSection,
    stopPracticeAudio,
    updatePractice,
    midiToPitchName,
  } = _practice;

  // ── MIDI shell — moved to packages/web/src/shell/shell-midi.ts (batch 101).
  const _midi = ShellMidi.createShellMidi({
    state,
    practice,
    t,
    navigator,
    getAudioCtx: _audio.getAudioCtx,
    dom: DomBag.pickDom(DOM, 'midiBadge', 'ptbInput', 'introHint', 'micMeter'),
    getInputSourcePref: () => prefs.inputSource,
    suspendMic: _audio.suspendMic,
    resumeMic: _audio.resumeMic,
    recoverLostMic: _audio.recoverLostMic,
    recover: _audio.recover,
    refreshIntroHint: () => refreshIntroHint(),
    showHitChip: (kind, msg) => showHitChip(kind, msg),
    getOnMidiNoteOn: () => onMidiNoteOn,
    getOnMidiNoteOff: () => onMidiNoteOff,
    getOnMidiCC: () => onMidiCC,
    getMatchNoteOnset: () => _practice.matchNoteOnset,
    // 較正中は鍵盤の押下をタップとして消費する（_calibration は後で作られる
    // ので getter 経由の遅延バインド）。
    getOnCalibrationTap: () => _calibration?.tapFromInstrument,
    isRunning: () => !!state.running,
    requestWakeLock,
    getTone: () => Tone,
    // 再開リワインド（resume runway）: ポーズ/バックグラウンド復帰時に約2拍
    // 巻き戻して助走を作る（rhythm/listen のみ — practice-visibility 側で判定）。
    getResumeRewindMs: () => Math.min(2500, Math.max(900, _practice.practiceBeatMs() * 2)),
    // I1: MIDI 切断（detach / BLE drop）時に押下中の鍵が幽霊点灯で残らないよう
    // midiState をクリア。midiState は _midiH 由来で後段束縛だが、この thunk は
    // 切断時にしか呼ばれないので前方参照で問題ない（getMidiState と同パターン）。
    clearHeldMidiNotes: () => {
      midiState.activeNotes.clear();
      midiState.sustainedNotes.clear();
      midiState.sustainOn = false;
    },
  });
  const {
    midiInput,
    isAppleMobile,
    initWebMIDI,
    rescanMidi,
    startMidiAutoRescan,
    stopMidiAutoRescan,
  } = _midi;

  // ── レイテンシ較正ウィザード (P2-22) — 設定パネルの「🎯 タップで自動
  //    そくてい」。クリック列に合わせた 10 タップの中央値を audioOffsetMs へ。
  const _calibration = LatencyCalibration.createLatencyCalibration({
    dom: { btn: DOM.calibrateBtn, status: DOM.calibrateStatus },
    isMidiActive: () => _midi.isMidiActive(),
    // 測定時の出力経路を記録するため（イヤホン交換後の「測り直して」検出）。
    getAudioRoute: () => _settings?.getAudioRoute?.(),
    getTone: () => Tone,
    ensureInstruments: () => _practice.ensureToneInstruments(),
    getMetronome: () => _practice.getToneInstruments().metronome,
    t,
    onResult: (v, meta) => {
      prefs.audioOffsetMs = v;
      practice.audioOffsetMs = v;
      // Store HOW it was measured. Without this a saved offset is
      // uninterpretable later: touch-measured does not apply to keyboard play,
      // and an offset measured on one output route does not apply to another.
      prefs.audioOffsetSource = meta.source;
      prefs.audioOffsetRoute = meta.route;
      savePrefs();
      refreshSettingsPanel();
    },
  });

  // ── Settings panel — moved to packages/web/src/shell/shell-settings.ts (batch 118).
  const _settings = ShellSettings.createShellSettings({
    dom: DOM,
    prefs,
    practice,
    state,
    getTone: () => Tone as unknown as { context?: unknown },
    midiInput,
    defaultAudioOffsetMs: DEFAULT_AUDIO_OFFSET_MS,
    savePrefs,
    t,
    modalFocus,
    rescanMidi: () => {
      void rescanMidi();
    },
    connectBleMidi: () => _midi.connectBleMidi(),
    applyInputSourcePref: () => _midi.applyInputSourcePref(),
    getInputStatus: () => _midi.getInputStatus(),
    // ネイティブ iOS: OS ペアリング画面を出したら poller を再起動して 1s
    // カデンツへ戻す — ペア直後の鍵盤が数秒以内に取り込まれる（プラグインの
    // listInputs が毎ポーリングで CoreMIDI を真に再列挙するようになった）。
    onNativePairingShown: () => {
      stopMidiAutoRescan();
      startMidiAutoRescan();
    },
    showSessionSummary: () => showSessionSummary(),
    pausePractice: () => {
      _midi.pausePractice();
      window.dispatchEvent(new Event('practicepausechange'));
    },
    resumePractice: () => {
      _midi.resumePractice();
      window.dispatchEvent(new Event('practicepausechange'));
    },
    // パネルを閉じたら較正のクリック列・タイマーを破棄（鳴りっぱなし防止）。
    // 中断（パネル閉じ）なので握り潰しフラグも解除（再入時の開始タップ
    // 取りこぼしを防ぐ — latency-calibration.stop 参照）。
    onPanelClose: () => _calibration.stop(true),
    // 音量スライダーのライブ反映 + 音名表記トグルのキャッシュ更新。
    applyToneVolumes: () => _practice.applyToneVolumes(),
    previewToneVolume: (layer: 'ghost' | 'backing' | 'metronome') =>
      _practice.previewToneVolume(layer),
    onNoteNamingChange: () => _practice.refreshLangCaches(),
    // A3: ノーツ速度変更 — 練習中なら lookahead を即再計算（パネルは
    // ポーズ中に開くので、位置ジャンプはモーダルの裏で起きる）。
    onNoteSpeedChange: () => {
      if (practice.enabled) _practice.recomputePracticeTimings();
    },
    // 進捗バックアップ（星/スタンプ/練習日 + 設定）。ライブラリ(曲)とは別。
    exportProgressBackup: () => {
      const progress = loadJSON('pianoViz_practice_v1', null);
      const prefsBlob = loadJSON('pianoViz_prefs', null);
      const stamp = new Date().toISOString();
      const json = ProgressBackup.serializeBackup(progress, prefsBlob, stamp);
      const blob = new Blob([json], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = 'piano-visualizer-progress-' + stamp.slice(0, 10) + '.json';
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      setTimeout(() => URL.revokeObjectURL(url), 5000);
    },
    importProgressBackup: async (file: Blob): Promise<void> => {
      // Throws on a bad/foreign file — settings-panel surfaces the message.
      const { progress, prefs: prefsBlob } = ProgressBackup.parseBackup(await file.text());
      // C2: write, then VERIFY the write actually persisted before reloading.
      // Previously a quota-full disk swallowed the failure and reloaded anyway
      // → "restore succeeded" but nothing restored. Now a failed write throws
      // (surfaced in the settings-panel status) instead of a false success.
      const okA = progress == null || saveJSON('pianoViz_practice_v1', progress);
      const okB = prefsBlob == null || saveJSON('pianoViz_prefs', prefsBlob);
      if (!okA || !okB) {
        throw new Error(t('restoreFailedStorage'));
      }
      location.reload();
    },
  });
  ({ open: openSettings, close: closeSettings, refresh: refreshSettingsPanel } = _settings);

  // ── MIDI handlers + render — moved to packages/web/src/shell/shell-midi-handlers.ts (batch 106).
  const _midiH = ShellMidiHandlers.createShellMidiHandlers({
    state,
    ctx,
    config: CONFIG,
    t,
    effectGlowPulse,
    spawnBurst,
    spawnStream,
    freeplayMoments: _freeplayMoments,
    ripples,
    Ripple,
    noteDisplayEl: DOM.noteDisplay,
    qhOptsMidi: QH_OPTS_MIDI,
    psOpts: PS_OPTS,
    cwOpts: CW_OPTS,
    wufOpts: WUF_OPTS,
    shadowBlurEnabled: CONFIG.SHADOW_BLUR_ENABLED,
    getPractice: () => practice,
    // noteDisplay の表示音名を練習レーンと同じ表（noteNaming + lang）に揃える。
    getDisplayNoteNames: () => _practice.getActiveNoteNames(),
    hideIntroHint: () => hideIntroHint(),
    finalizeNoteHold: (midi) => finalizeNoteHold(midi),
    getScreen: _vp.getScreen,
    getKbHeight: _vp.getKbHeight,
    getKbSafeBottom: _vp.getKbSafeBottom,
  });
  const {
    midiState,
    noteThemeColor,
    showNoteDisplay,
    onMidiNoteOn,
    onMidiNoteOff,
    onMidiCC,
    drawMidiKeyboard,
    drawMidiBeams,
    drawMidiChordDisplay,
  } = _midiH;
  window.addEventListener('langchange', () => _midiH.refreshLabels());

  // ── Practice lane — moved to packages/web/src/shell/shell-practice-lane.ts (batch 117).
  const _practiceLane = ShellPracticeLane.createShellPracticeLane({
    ctx,
    practice,
    state,
    midiInput,
    config: CONFIG,
    t,
    osmdAdapter,
    practiceElapsedMs,
    practiceRealElapsedMs,
    noteThemeColor,
    midiToPitchName,
    drawPracticeLane: PianoCore.drawPracticeLane,
    cachedOsmdRect: _vp.cachedOsmdRect,
    osmdContainerEl: DOM.osmdContainer,
    getScreen: _vp.getScreen,
    getKbHeight: _vp.getKbHeight,
    getKbSafeBottom: _vp.getKbSafeBottom,
    getSafeRight: _vp.getSafeRight,
    getCurrentLayoutMode: () => _vp.layout.getCurrentLayoutMode(),
    getTopClusterBottom: () => _vp.layout.getTopClusterBottom(),
    getCurrentSong: () => currentSong,
    laneLookaheadMs: _practice.getLaneLookaheadMs(),
    countInMs: _practice.getCountInMs(),
    getJudgeProfile: _practice.getJudgeProfile,
  });
  _practice.setPracticeLane(_practiceLane.instance);
  function drawPracticeLane(timeMs: number): void {
    _practiceLane.draw(timeMs);
  }

  // ── Add-song modal + Section editor — moved to packages/web/src/shell/shell-add-song.ts (batch 102).
  const _addSong = ShellAddSong.createShellAddSong({
    document,
    isSongIdRetired: (id: string) =>
      !!(practice.progress as { deletedSongs?: Record<string, number> } | null)?.deletedSongs?.[id],
    songs: SONGS,
    t,
    modalFocus,
    // A1: _ui は下段で初期化されるが、この thunk はユーザー曲の
    // load/add/rename/delete 時（boot 完了後）にしか呼ばれないので前方参照で安全。
    refreshTitleStrip: () => _ui.refreshJournal(),
    onLibraryChanged: () => noteLibraryChanged(),
    fetchLibrary,
    openUserDb,
    userDbAll,
    userDbPut,
    unzipMxlToXmlText,
    userDbStoreName: USER_DB_STORE,
    userSongStore: _userSongStore,
    autoSectionDefs: PianoCore.autoSectionDefs,
    getLang: () => prefs.lang,
    getLibrary: () => _lib.getOnlineLibrary(),
    setLibrary: (entries) => _lib.setOnlineLibrary(entries),
    getCurrentSong: () => currentSong,
    selectSong: (id) => _ui.selectSong(id),
    songPanelHeaderDom: DomBag.pickDom(DOM, 'songTitle', 'songComposer'),
  });
  const { byId, domAddSong: DOM_ADDSONG, domSecEdit: DOM_SECEDIT } = _addSong;
  ({ closeSectionEditor, openAddSongModal, closeAddSongModal } = _addSong);

  // 練習時間（分）の累積 (P2-19)。所要 = practiceRealElapsedMs（ポーズ・
  // タブ非表示中は clock rebase で除外済み）。累積のみ・目標/未達表示なし。
  // 結果カード（ShellUi）とループ周回（ShellPractice）の両方から呼ばれる。
  function recordPracticeMinutesImpl(): number {
    try {
      const prog = (practice.progress ?? loadPracticeProgress()) as PianoCore.PracticeProgress;
      practice.progress = prog;
      const added = PianoCore.recordPracticeMinutes(
        prog,
        PianoCore.formatDateKey(new Date()),
        practiceRealElapsedMs() / 60000
      );
      savePracticeProgress();
      return added;
    } catch {
      /* 時間記録は非クリティカル — 完了フローを止めない */
      return 0;
    }
  }

  // ── UI cluster — moved to packages/web/src/shell/shell-ui.ts (batch 108).
  const _ui = ShellUi.createShellUi({
    document,
    songs: SONGS,
    dom: DOM,
    t,
    getOsmd,
    state,
    practice,
    midiInput,
    isMidiActive: () => _midi.isMidiActive(),
    getInputStatus: () => _midi.getInputStatus(),
    midiState,
    modalFocus,
    playStampCelebration: () => _practice.playStampCelebration(),
    prefs,
    savePrefs,
    config: CONFIG,
    dateKey: PianoCore.formatDateKey,
    getCurrentSong: () => currentSong,
    setCurrentSong: (s) => {
      currentSong = s;
    },
    setOsmd: (o) => _osmd.setOsmd(o),
    clearHighlights: () => _osmd.cursor.clearHighlights(),
    loadCurrentScore: () => _osmd.loadCurrentScore(),
    songProg,
    loadPracticeProgress,
    savePracticeProgress,
    recordPracticeDay,
    recordPracticeMinutes: recordPracticeMinutesImpl,
    startPracticeSection,
    stopPracticeAudio,
    initAudio: _audio.initAudio,
    initBgStars: _vp.initBgStars,
    loop,
    alertAudioInitError: (e) => _ui.alertAudioInitError(e),
    initWebMIDI,
    startMidiAutoRescan,
    stopMidiAutoRescan,
    rescanMidi,
    releaseWakeLock,
    requestWakeLock,
    pausePractice: () => _midi.pausePractice(),
    resumePractice: () => _midi.resumePractice(),
    isPracticePaused: () => _midi.isPracticePaused(),
    resetSession,
    hideIntroHint: () => _ui.hideIntroHint(),
    openAddSong: () => openAddSongModal(),
    effectGoldenBurst,
    effectStarShower,
    effectFlowerBurst,
    playSongClear: () => _practice.playSongClear(),
    setupHiDPICanvas: ShellHelpers.setupHiDPICanvas,
    clamp01,
    remoteLogEnabled: REMOTE_LOG_ENABLED,
    getHeight: () => _vp.getScreen().H,
    byId,
  });
  const { showHitChip, refreshIntroHint, hideIntroHint, renderSongPanel } = _ui;
  ({ renderResultCard, completePracticeSection } = _ui);
  closeJournalModal = () => _ui.closeJournal();
  closePianistEditor = () => _ui.closePianistEditor();
  isPianistEditorOpen = () => _ui.isPianistEditorOpen();
  _ui.installPracticeSongButtons();

  // ── Dev-mode shell — moved to packages/web/src/shell/shell-dev-mode.ts (batch 154).
  ShellDevMode.createShellDevMode({
    document,
    dom: DOM,
    ctx,
    state,
    practice,
    prefs,
    midiInput,
    midiState,
    particles,
    ripples,
    themes: CONFIG.THEMES,
    t,
    setLang,
    applyTheme,
    onMidiNoteOn,
    onMidiNoteOff,
    getEnergy,
    wufOpts: WUF_OPTS,
    drawBgStars,
    drawAurora,
    drawGroundFlowers,
    openUserDb,
    userDbAll,
    userDbPut,
    removeUserSong,
    isAppleMobile,
    openSettings,
    closeSettings,
    openAddSongModal,
    closeAddSongModal,
    appVersion: typeof __APP_VERSION__ !== 'undefined' ? __APP_VERSION__ : undefined,
    buildDate: typeof __BUILD_DATE__ !== 'undefined' ? __BUILD_DATE__ : undefined,
    domAddSong: { modal: DOM_ADDSONG.modal },
    getScreen: _vp.getScreen,
    getAudioCtx: _audio.getAudioCtx,
    getCurrentSong: () => currentSong,
    completePracticeSection: () => completePracticeSection(),
    decayWakeUpFlash: PianoCore.decayWakeUpFlash,
    drawCenterGlow: PianoCore.drawCenterGlow,
    renderFrame: RenderFrame,
    audioInit: AudioInit,
  });

  // Initialize progress on load (so the panel works without audio start) +
  // install ▶ Start button.
  practice.progress = loadPracticeProgress();
  _ui.refreshJournal();
  followOtherTabs({
    target: window,
    isBusy: () => !!practice.enabled,
    adopt: () => _practice.adoptOtherTabProgress(),
    onAdopted: () => _ui.refreshJournal(),
  });
  _ui.installStartButtons();

  // ── M1: boot-time MIDI init（業界標準）──────────────────────────
  // requestMIDIAccess はページロードで要求する — 権限済みの再訪では無音で
  // 即接続し、タイトル画面から鍵盤が生きる（従来は曲選択/▶まで一切呼ばず、
  // タイトル画面では鍵盤が完全無反応・ネイティブ iOS の OS ペアリング
  // イベントも捨てられていた）。ゼロポートなら statechange + ポーラーが
  // 監視を続け、ホットプラグは即アタッチ。iPad Safari（Web MIDI 無し）は
  // platformBlocked を立てるだけの安全な no-op。
  void initWebMIDI();
  // M3: 既知（許可済み）BLE-MIDI デバイスへのサイレント再接続 —
  // getDevices 対応ブラウザのみ（非対応・未許可は即 false）。鍵盤の電源が
  // 入っていれば、前回ペアした BLE 鍵盤がチューザー無しで繋がる。
  void _midi.reconnectKnownBle();

  // ── Cloud sync: opt-in, so this is inert (no network) until connected. ──
  const googleProvider = CloudProviderGoogle.createGoogleProviderForPlatform(
    (
      window as {
        Capacitor?: Parameters<typeof CloudProviderGoogle.createGoogleProviderForPlatform>[0];
      }
    ).Capacitor
  );
  let cloudUi: CloudSyncUi.CloudSyncUi | null = null;
  const cloudSync = CloudSync.createCloudSync({
    store: { loadJSON, saveJSON },
    providers: googleProvider ? { google: googleProvider } : {},
    getProgress: () => practice.progress as PianoCore.PracticeProgress | null,
    applyProgress: (merged) => {
      // In place: practice.progress is a long-lived object.
      const live = practice.progress as unknown as Record<string, unknown>;
      for (const key of Object.keys(live)) delete live[key];
      Object.assign(live, merged);
      savePracticeProgress();
      _ui.refreshJournal();
    },
    getPrefs: () => prefs,
    applyPrefs: (values) => {
      CloudSync.assignSyncedPrefs(prefs, values);
      savePrefs();
    },
    isBusy: () => !!practice.enabled,
    onStatusChange: (status) => cloudUi?.refresh(status),
    // Songs the player added follow them between devices (library-sync.ts).
    library: LibrarySync.createLibrarySync({
      store: _userSongStore,
      fetchBundled: _lib.fetchBundledScore,
      sha256Hex: _lib.sha256Hex,
      isBusy: () => !!practice.enabled,
      // Only a song the player is looking at: `currentSong` is never null, it
      // starts on a built-in.
      getCurrentSongId: () =>
        DOM.songPanel?.classList.contains('visible') ? (currentSong?.id ?? null) : null,
      onApplied: () => {
        _addSong.renderUserSongButtons();
        _ui.refreshJournal();
      },
    }),
    pollIntervalMs: CloudSync.SYNC_POLL_INTERVAL_MS,
  });
  noteLibraryChanged = () => cloudSync.noteLibraryChanged();
  _prefsStore.onSaved((key) => cloudSync.noteSaved(key));
  cloudUi = CloudSyncUi.createCloudSyncUi({
    dom: {
      cloudConnectBtn: DOM.cloudConnectBtn,
      cloudSyncNowBtn: DOM.cloudSyncNowBtn,
      cloudDisconnectBtn: DOM.cloudDisconnectBtn,
      cloudDeleteBtn: DOM.cloudDeleteBtn,
      cloudStatus: DOM.cloudStatus,
      titleCloudChip: DOM.titleCloudChip,
    },
    sync: cloudSync,
    available: googleProvider !== null,
    t,
    reload: () => location.reload(),
  });
  window.addEventListener('langchange', () => cloudUi?.refresh());
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') cloudSync.onForeground();
    else cloudSync.onBackground();
  });
  // Back online: whatever could not be uploaded goes now, not at the next save.
  window.addEventListener('online', () => cloudSync.onForeground());
  // The last chance on the web: a tab closed without ever being hidden.
  window.addEventListener('pagehide', () => cloudSync.onBackground());
  cloudSync.start();
}
