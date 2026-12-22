// UI shell — Phase 0d batch 108.
//
// Bundles the user-flow UI cluster: intro-hint + result-card +
// song-panel render+controls + select-song + practice-flow +
// the two boot-session start buttons. These all participate in the
// "title screen → song picker → practice → result → back to title"
// state machine.
//
// Many cross-references between the children (result-card writes
// into `completePracticeSection` / `renderResultCard`; song-panel
// reads `songProg`; practice-flow exposes `returnToTitle` etc.).
// Bundling lets us hide that orchestration behind the public surface.

import type { MidiState } from '@piano/core';
import type { MidiInputRef } from './shell-midi';
import type { InitialGameState } from '../game/game-state-init';
import type { InitialPrefs, InitialPracticeState } from '../practice/practice-state-init';
import type { PianoConfig } from './piano-config';
import * as PianoCore from '@piano/core';
import type { T } from '@piano/core';
import * as IntroHintUi from '../game/intro-hint-ui';
import * as ResultCard from '../practice/result-card';
import { ADD_SONG_SENTINEL } from '../practice/result-card';
import type { AttemptCompletionInput } from '../practice/result-card';
import * as JournalModal from '../ui/journal-modal';
import type { JournalSongRef } from '../ui/journal-modal';
import * as PianistEditor from '../ui/pianist-editor';
import * as FirstRunWelcome from '../ui/first-run-welcome';
import * as TitleSongTiles from '../ui/title-song-tiles';
import { PIANIST_AVATARS } from './prefs-storage';
import * as SongPanelRender from '../practice/song-panel-render';
import * as SongPanelControls from '../practice/song-panel-controls';
import * as SelectSong from '../practice/select-song';
import * as PracticeFlow from '../practice/practice-flow';
import * as BootSession from './boot-session';
import * as DomBag from './dom-bag';
import * as Icons from '../ui/icons';

export interface ShellUiDeps {
  document: Document;
  songs: any;
  state: InitialGameState;
  practice: InitialPracticeState;
  midiInput: MidiInputRef;
  /** Is MIDI the input that drives scoring + visuals? (prefs.inputSource ×
   *  a port being attached — ShellMidi.isMidiActive.) */
  isMidiActive: () => boolean;
  /** ShellMidi.getInputStatus — the resolved input situation. */
  getInputStatus?: () => { active: 'midi' | 'mic'; waiting: boolean };
  /** G5: Journal モーダルのフォーカストラップ＋復元に使う（settings 等と共通）。 */
  modalFocus?: { open(el: HTMLElement): void; close(el: HTMLElement): void };
  /** SE（最小版）: スタンプ獲得時の控えめな祝福音（結果画面）。省略可。 */
  playStampCelebration?: () => void;
  midiState: MidiState;
  prefs: InitialPrefs;
  savePrefs?: () => void;
  config: PianoConfig;
  /** Mutable currentSong — getter/setter. */
  getCurrentSong: () => any;
  setCurrentSong: (s: unknown) => void;
  dom: DomBag.DomBag;
  t: T;
  dateKey: (d: Date) => string;
  /** OSMD shell. */
  getOsmd: () => any;
  setOsmd: (o: unknown) => void;
  clearHighlights: () => void;
  loadCurrentScore: () => Promise<void>;
  /** Practice cluster forwarders. */
  songProg: () => any;
  loadPracticeProgress: () => any;
  savePracticeProgress: () => void;
  recordPracticeDay: () => void;
  /** Accumulate the just-finished attempt's elapsed time onto today's
   *  practice-minute bucket + persist (P2-19). */
  recordPracticeMinutes: () => void;
  startPracticeSection: (sectionIdx: number) => Promise<boolean>;
  stopPracticeAudio: () => void;
  /** Audio + boot. */
  initAudio: () => Promise<void>;
  initBgStars: () => void;
  loop: (timeMs: number) => void;
  alertAudioInitError: (e: unknown) => void;
  /** MIDI input forwarders. */
  initWebMIDI: () => Promise<any>;
  startMidiAutoRescan: () => void;
  stopMidiAutoRescan: () => void;
  rescanMidi: (silent?: boolean) => Promise<boolean>;
  /** Misc shell forwarders. */
  releaseWakeLock: () => void;
  requestWakeLock: () => Promise<unknown>;
  hideIntroHint: () => void;
  resetSession: () => void;
  /** Open the "Add a song" modal — used by the endgame stretch CTA that
   *  routes to new content when every touched song is maxed out. */
  openAddSong?: () => void;
  /** 明示ポーズ (⏸ / 設定パネル) — practice-flow の ⏸ ボタン用。 */
  pausePractice?: () => void;
  resumePractice?: () => void;
  isPracticePaused?: () => boolean;
  /** Effects + visual primitives. */
  effectGoldenBurst: any;
  effectStarShower: any;
  effectFlowerBurst: any;
  /** Milestone piano fanfare for a full-song clear (result screen). */
  playSongClear?: () => void;
  /** Score helpers. */
  setupHiDPICanvas: (
    canvas: HTMLCanvasElement,
    w: number,
    h: number
  ) => CanvasRenderingContext2D | null;
  clamp01: (n: number) => number;
  remoteLogEnabled: boolean;
  getHeight: () => number;
  /** byId shorthand — for the `resTryPlay` element pickup. */
  byId: (id: string) => HTMLElement;
}

export interface ShellUi {
  /** showHitChip — invoked from MIDI handlers + score-loader after-load.
   *  Optional xPx/yPx place the chip at a note's key (default centered);
   *  optional `channel` gives a feedback dimension its own throttle budget
   *  (see intro-hint-ui) so two channels can't swallow each other. */
  showHitChip: (kind: string, text: string, xPx?: number, yPx?: number, channel?: string) => void;
  /** intro-hint-ui forwarders. */
  refreshIntroHint: () => void;
  showRunningUI: () => void;
  hideIntroHint: () => void;
  alertAudioInitError: (e: unknown) => void;
  /** Result-card forwarders — assigned by the shell into placeholders. */
  renderResultCard: () => void;
  completePracticeSection: () => void;
  /** Song-panel render thunk. */
  renderSongPanel: () => void;
  /** SelectSong + practice-song-btn listener installed via hook. */
  selectSong: (songId: string) => void;
  installPracticeSongButtons: () => void;
  /** PracticeFlow.returnToTitle — assigned to the shell placeholder. */
  returnToTitle: () => void;
  /** Boot start button installers — `installStartButtons(opts)` registers
   *  click handlers on both start buttons. */
  installStartButtons: () => void;
  /** 0.14 — Practice journal forwarders. */
  refreshJournal: () => void;
  openJournal: (initialTab?: 'repertoire' | 'stamps' | 'calendar') => void;
  closeJournal: () => void;
  closePianistEditor: () => void;
  isPianistEditorOpen: () => boolean;
}

export function createShellUi(deps: ShellUiDeps): ShellUi {
  const { document: doc, dom, t } = deps;

  // ── Intro-hint UI + hit feedback chip ──
  const _introHintUi = IntroHintUi.createIntroHintUi({
    dom: DomBag.pickDom(dom, 'introHint', 'startScreen', 'hud', 'micMeter'),
    state: deps.state,
    midiInput: deps.midiInput,
    isMidiActive: deps.isMidiActive,
    getInputStatus: deps.getInputStatus,
    practice: deps.practice,
    t,
    getHeight: deps.getHeight,
    requestWakeLock: () => deps.requestWakeLock(),
    startMidiAutoRescan: deps.startMidiAutoRescan,
    rescanMidi: deps.rescanMidi,
  });

  const showHitChip = (kind: string, text: string, xPx?: number, yPx?: number, channel?: string) =>
    _introHintUi.showHitChip(kind, text, xPx, yPx, channel);

  // ── Practice journal (must be built before result-card so its
  //    onSectionAttemptDone hook can delegate to _journal.applyAttempt) ──
  function buildJournalSongRefs(): JournalSongRef[] {
    const out: JournalSongRef[] = [];
    const songsObj = deps.songs as Record<string, any>;
    for (const id of Object.keys(songsObj)) {
      const s = songsObj[id];
      if (!s || typeof s !== 'object') continue;
      const titleKey: string = s.titleKey ?? '__userTitle:' + id;
      const composer: string | undefined = s._userComposer
        ? String(s._userComposer)
        : s.composerKey
          ? t(s.composerKey)
          : undefined;
      // s.sections は曲ロード後にしか populate されない（makeSong は
      // sections:[] で、実体は sectionDefs にある）。タイトル画面は曲未ロード
      // なので、空なら静的な sectionDefs にフォールバックする。これが無いと
      // mastery strip の star 総数が 0 になり「0/0 星」と表示されていた
      // （section id は sectionDefs=sections で一致し、進捗の star とも整合）。
      const secSource: any[] =
        Array.isArray(s.sections) && s.sections.length > 0
          ? s.sections
          : Array.isArray(s.sectionDefs)
            ? s.sectionDefs
            : [];
      const sections: JournalSongRef['sections'] = secSource.map((sec: any, i: number) => ({
        id: String(sec.id ?? String.fromCharCode(65 + i)),
        nameKey: String(sec.nameKey ?? ''),
      }));
      const difficulty = ['sprout', 'leaf', 'tree', 'mountain'].includes(s.difficulty)
        ? (s.difficulty as JournalSongRef['difficulty'])
        : undefined;
      out.push({ id, titleKey, composer, difficulty, sections });
    }
    return out;
  }
  const _journal = JournalModal.createJournalModal({
    dom: DomBag.pickDom(
      dom,
      'journalBtn',
      'journalModal',
      'journalCloseBtn',
      'journalPianistCard',
      'journalWeeklyMeter',
      'journalLibraryRollup',
      'journalRepertoireList',
      'journalStampsGrid',
      'journalCalendar',
      'journalActivityList',
      'libraryMasteryStrip',
      'resStampsEarned',
      'sectionBannerHint'
    ),
    modalFocus: deps.modalFocus,
    playStampCelebration: deps.playStampCelebration,
    getProgress: () => deps.practice.progress as PianoCore.PracticeProgress,
    getSongs: () => buildJournalSongRefs(),
    saveProgress: () => deps.savePracticeProgress(),
    getSessionPeakFlow: () => Number(deps.state.peakFlow ?? 0),
    t,
    formatDateKey: PianoCore.formatDateKey,
    getPianistIdentity: () => ({
      name: deps.prefs.pianistName,
      commitYear: deps.prefs.pianistCommitYear,
    }),
    setPianistIdentity: (id) => {
      deps.prefs.pianistName = id.name;
      deps.prefs.pianistCommitYear = id.commitYear;
      deps.prefs.pianistAvatar = id.avatar;
      deps.savePrefs?.();
    },
    openPianistEditor: () => _pianistEditor.open(),
  });

  function getPianistIdentity(): JournalModal.PianistIdentity {
    const p = deps.prefs;
    const avatar = typeof p.pianistAvatar === 'string' ? p.pianistAvatar : undefined;
    return {
      name: p.pianistName,
      commitYear: p.pianistCommitYear,
      avatar: avatar && PIANIST_AVATARS.includes(avatar) ? avatar : undefined,
    };
  }

  function renderPianistBadge(): void {
    const target = dom.startScreenPianistBadge;
    if (!target) return;
    const id = getPianistIdentity();
    target.innerHTML = '';
    if (!id.name) return;
    const avatar = document.createElement('span');
    avatar.className = 'start-pianist-avatar';
    avatar.textContent = id.avatar ?? '🎹';
    const name = document.createElement('span');
    name.className = 'start-pianist-name';
    name.textContent = t('startScreenPianistGreetingFmt', { name: id.name });
    target.appendChild(avatar);
    target.appendChild(name);
  }

  const _pianistEditor = PianistEditor.createPianistEditor({
    dom: DomBag.pickDom(
      dom,
      'pianistEditModal',
      'pianistEditCloseBtn',
      'pianistAvatarGrid',
      'pianistNameInput',
      'pianistCommitInput',
      'pianistEditCancelBtn',
      'pianistEditSaveBtn'
    ),
    getIdentity: getPianistIdentity,
    setIdentity: (id) => {
      deps.prefs.pianistName = id.name;
      deps.prefs.pianistCommitYear = id.commitYear;
      deps.prefs.pianistAvatar = id.avatar;
      deps.savePrefs?.();
    },
    onSaved: () => {
      _journal.render();
      _journal.renderLibraryStrip();
      renderPianistBadge();
      // Setting a name counts as engaging with identity → the welcome retires.
      refreshFirstRun();
    },
    t,
  });

  renderPianistBadge();

  // ── Title-screen song tiles: each tile shows its own progress ──
  const _songTiles = TitleSongTiles.createTitleSongTiles({
    dom: DomBag.pickDom(dom, 'startScreen'),
    getSongs: () => buildJournalSongRefs(),
    getProgress: () => deps.practice.progress,
    t,
  });

  // ── First-run welcome (onboarding) ──
  /** Any real progress at all → the app has been used, so the welcome is done. */
  function hasAnyProgress(prog: PianoCore.PracticeProgress | null | undefined): boolean {
    if (!prog || typeof prog !== 'object') return false;
    if (Object.keys(prog.earnedStamps ?? {}).length > 0) return true;
    if ((prog.streakDays ?? []).length > 0) return true;
    for (const sp of Object.values(prog.songs ?? {})) {
      for (const sec of Object.values(sp?.sections ?? {})) {
        if ((sec?.stars ?? 0) >= 1) return true;
      }
    }
    return false;
  }
  /** Recommended first song: the easier built-in (fur_elise) if present, else
   *  the first registered song. */
  function recommendedFirstSong(): FirstRunWelcome.FirstRunRecommended | null {
    const songs = deps.songs as Record<string, any>;
    const pick = songs['fur_elise'] ?? Object.values(songs)[0];
    if (!pick || !pick.id || !pick.titleKey) return null;
    return { id: pick.id, titleKey: pick.titleKey };
  }
  const shouldShowWelcome = (): boolean => {
    const p = deps.prefs;
    if (p.welcomeDismissed) return false;
    if (p.pianistName) return false; // already engaged with the identity flow
    const prog = deps.practice.progress ?? deps.loadPracticeProgress();
    return !hasAnyProgress(prog);
  };
  /** Add/remove the "👈 Start here" chip on the recommended song's button so a
   *  first-timer's eye is pulled to it (redundant with the welcome CTA). */
  function paintStartHereChip(): void {
    doc.querySelectorAll('.practice-song-btn .start-here-chip').forEach((c) => c.remove());
    if (!shouldShowWelcome()) return;
    const rec = recommendedFirstSong();
    if (!rec) return;
    const btn = doc.querySelector('.practice-song-btn[data-song="' + rec.id + '"]');
    const label = btn?.querySelector('.mode-btn-label');
    if (!label) return;
    const chip = doc.createElement('span');
    chip.className = 'start-here-chip';
    chip.textContent = t('startHereChip');
    label.appendChild(chip);
  }
  const _welcome = FirstRunWelcome.createFirstRunWelcome({
    container: dom.firstRunWelcome,
    t,
    shouldShow: shouldShowWelcome,
    recommended: recommendedFirstSong,
    selectSong: (id: string) => selectSong(id),
    openPianistEditor: () => _pianistEditor.open(),
    persistDismissed: () => {
      deps.prefs.welcomeDismissed = true;
      deps.savePrefs?.();
    },
  });
  function refreshFirstRun(): void {
    _welcome.refresh();
    paintStartHereChip();
  }

  // ── J4: practice-session recap ──────────────────────────────────────
  // Accumulate what happened this practice session (best stars per section,
  // attempt count), then show a gentle recap card on return-to-title. Session-
  // scoped, never persisted; no goals / no shortfall copy (banned-list).
  const _recap = { best: new Map<string, number>(), attempts: 0 };
  function recordRecapAttempt(input: {
    songId: string;
    sectionId: string;
    stars: number;
    isListenMode: boolean;
  }): void {
    if (input.isListenMode) return; // listening isn't a scored attempt
    _recap.attempts++;
    const key = input.songId + ':' + input.sectionId;
    _recap.best.set(key, Math.max(_recap.best.get(key) ?? 0, input.stars));
  }
  function songTitle(songId: string): string {
    const s = (deps.songs as Record<string, { titleKey?: string }>)[songId];
    return s?.titleKey ? t(s.titleKey) : songId;
  }
  function renderPracticeRecap(): void {
    const el = dom.practiceRecap;
    if (!el) return;
    if (_recap.attempts === 0) {
      el.hidden = true;
      el.innerHTML = '';
      return;
    }
    let clearedSections = 0;
    let starsThisSession = 0;
    for (const s of _recap.best.values()) {
      if (s >= 1) clearedSections++;
      starsThisSession += s;
    }
    // Today's practice minutes (already tracked by recordPracticeMinutes).
    const prog = (deps.practice as { progress?: { minutesByDay?: Record<string, number> } })
      .progress;
    const todayKey = PianoCore.formatDateKey(new Date());
    const todayMin = Math.round(prog?.minutesByDay?.[todayKey] ?? 0);

    el.innerHTML = '';
    const head = document.createElement('div');
    head.className = 'recap-head';
    head.textContent = t('recapTitle');
    el.appendChild(head);
    const stats = document.createElement('div');
    stats.className = 'recap-stats';
    const chip = (icon: Icons.IconName, txt: string): HTMLElement => {
      const c = document.createElement('span');
      c.className = 'recap-chip';
      Icons.setIconLabel(c, icon, txt);
      return c;
    };
    if (clearedSections > 0)
      stats.appendChild(chip('done', t('recapClearedFmt', { n: clearedSections })));
    if (starsThisSession > 0) stats.appendChild(chip('star', String(starsThisSession)));
    if (todayMin >= 1) stats.appendChild(chip('time', t('minutesValueFmt', { v: todayMin })));
    // Attempts always non-zero here — a floor so the card is never empty.
    if (stats.childElementCount === 0) stats.appendChild(chip('song', String(_recap.attempts)));
    el.appendChild(stats);
    el.hidden = false;
  }
  function resetPracticeRecap(): void {
    _recap.best.clear();
    _recap.attempts = 0;
  }

  // ── J6: "▶ Continue" back into the last practiced song ──────────────
  function renderContinueButton(): void {
    const el = dom.titleContinue;
    if (!el) return;
    const prog = (deps.practice as { progress?: { lastSongId?: string } }).progress;
    const lastId = prog?.lastSongId;
    const songs = deps.songs as Record<string, { id?: string; titleKey?: string }>;
    if (!lastId || !songs[lastId]) {
      el.hidden = true;
      el.innerHTML = '';
      return;
    }
    el.innerHTML = '';
    const btn = document.createElement('button');
    btn.className = 'mode-btn title-continue-btn';
    btn.innerHTML =
      '<span class="mode-btn-label">▶ ' +
      t('continueLabel') +
      ' <span class="title-continue-song"></span></span>';
    (btn.querySelector('.title-continue-song') as HTMLElement).textContent = songTitle(lastId);
    btn.addEventListener('click', () => selectSong(lastId));
    el.appendChild(btn);
    el.hidden = false;
  }

  /** Called on every return-to-title (all paths funnel through practice-flow). */
  function onReturnedToTitle(): void {
    renderPracticeRecap();
    resetPracticeRecap();
    renderContinueButton();
  }

  // ── Result-card ──
  const SECTION_IDS = ['A1', 'B', 'A2'];
  const _resultCard = ResultCard.createResultCard({
    dom: DomBag.pickDom(
      dom,
      'sectionResult',
      'resTitle',
      'resSectionName',
      'resStars',
      'resAcc',
      'resTiming',
      'resDuration',
      'resDurationRow',
      'resCombo',
      // 誤打の事実行。result-card は読むのにここに無く、A4 の「よけいな音 n」は
      // 一度も表示されていなかった（dom-wiring.test.ts が検出）。
      'resExtraRow',
      'resExtra',
      'resBadges',
      'resDetails',
      'resDetailsToggle',
      'resJudge',
      'resJudgeTitle',
      'resJudgeBar',
      'resJudgeRows',
      'resJudgeErrorChart',
      'resJudgeSpread',
      'resJudgeTendency',
      'resJudgeHoldTitle',
      'resJudgeHoldRows',
      'resJudgeHold',
      'resJudgeCond',
      'resMsg',
      'resNoScoreFacts',
      'resFocus',
      'resUnlock',
      'resSelfAssess',
      'resFeelTricky',
      'resFeelOk',
      'resFeelGreat',
      'resFeelResult',
      'resHistoryWrap',
      'resHistoryChart',
      'resNext',
      'resStretch',
      'resTryPlay',
      'resRetrySlow',
      'resTempoShift'
    ),
    practice: deps.practice,
    getCurrentSong: deps.getCurrentSong,
    songProg: deps.songProg,
    sectionIds: SECTION_IDS,
    stopPracticeAudio: deps.stopPracticeAudio,
    releaseWakeLock: deps.releaseWakeLock,
    recordPracticeDay: deps.recordPracticeDay,
    recordPracticeMinutes: deps.recordPracticeMinutes,
    savePracticeProgress: deps.savePracticeProgress,
    computeStars: PianoCore.computeStars,
    summarizeJudgements: PianoCore.summarizeJudgements,
    // 判定条件のスナップショット（リザルトに表示 + 履歴に記録）。
    getJudgeStrictness: () => deps.prefs.judgeStrictness,
    isExactInput: () => !!deps.midiInput.enabled,
    resolveResultTier: PianoCore.resolveResultTier,
    pickSectionFocus: PianoCore.pickSectionFocus,
    planSectionScaffold: PianoCore.planSectionScaffold,
    tempoTiers: PianoCore.TEMPO_TIERS,
    planTempoStepUp: PianoCore.planTempoStepUp,
    planTempoStepDown: PianoCore.planTempoStepDown,
    sectionTempoUnlocks: PianoCore.sectionTempoUnlocks,
    computeUnlocks: PianoCore.computeUnlocks,
    effectGoldenBurst: deps.effectGoldenBurst,
    effectStarShower: deps.effectStarShower,
    effectFlowerBurst: deps.effectFlowerBurst,
    playSongClear: deps.playSongClear,
    setupHiDPICanvas: deps.setupHiDPICanvas,
    clamp01: deps.clamp01,
    t,
    remoteLogEnabled: deps.remoteLogEnabled,
    onSectionAttemptDone: (input: AttemptCompletionInput) => {
      // J4: fold into the session recap (skips listen internally).
      recordRecapAttempt({
        songId: input.songId,
        sectionId: input.sectionId,
        stars: input.stars,
        isListenMode: input.isListenMode,
      });
      const earned = _journal.applyAttempt({
        songId: input.songId,
        sectionId: input.sectionId,
        stars: input.stars,
        accPct: input.accPct,
        tempoPct: input.tempoPct,
        sectionBestCombo: input.sectionBestCombo,
        isListenMode: input.isListenMode,
        priorStars: input.priorStars,
        priorBestPct: input.priorBestPct,
      });
      // Amplify the highest-rarity stamp this attempt with extra
      // particle effects; commons stay text-only so the rarer moments
      // don't get diluted.
      if (earned.length > 0) {
        const rank: Record<string, number> = {
          common: 0,
          rare: 1,
          epic: 2,
          legendary: 3,
        };
        let topRank = -1;
        let topRarity = '';
        for (const id of earned) {
          const def = _journal.getStampDef(id);
          if (!def) continue;
          const r = rank[def.rarity] ?? 0;
          if (r > topRank) {
            topRank = r;
            topRarity = def.rarity;
          }
        }
        if (topRarity === 'legendary') {
          deps.effectGoldenBurst();
          deps.effectStarShower(12);
        } else if (topRarity === 'epic') {
          deps.effectFlowerBurst();
          deps.effectStarShower(6);
        } else if (topRarity === 'rare') {
          deps.effectStarShower(3);
        }
      }
      return earned;
    },
    getStretchSongId: () => {
      const current = deps.getCurrentSong();
      const currentId = (current && typeof current === 'object' && current.id) || '';
      return _journal.pickStretchSong(currentId);
    },
  });

  // resStretch click — jump to the suggested stretch song, OR (endgame) route
  // to "add more songs" when every touched song is maxed out. selectSong closes
  // the result card via the song-panel transition; the add-song modal opens
  // over it.
  dom.resStretch.addEventListener('click', () => {
    const id = (dom.resStretch as HTMLElement).dataset.songId;
    if (!id) return;
    dom.sectionResult.classList.remove('visible');
    if (id === ADD_SONG_SENTINEL) {
      deps.openAddSong?.();
      return;
    }
    selectSong(id);
  });

  // ── Song-panel render ──
  const _songPanelRender = SongPanelRender.createSongPanelRender({
    dom: DomBag.pickDom(
      dom,
      'songTitle',
      'songComposer',
      'streakCount',
      'streakCal',
      'songBpmHint',
      'tempoRow',
      'sectionList',
      'ghostToggle',
      'metronomeToggle',
      'ghostRow',
      'metronomeRow',
      'fullSongRow',
      'fullSongToggle',
      'loopRow',
      'loopToggle',
      'modeHint',
      'songPreflightHint',
      'songTargetHint',
      'songPreflightText',
      'songPreflightApply',
      'songStart'
    ),
    practice: deps.practice,
    getCurrentSong: deps.getCurrentSong,
    songProg: deps.songProg,
    t,
    dateKey: deps.dateKey,
  });
  const renderSongPanel = _songPanelRender.render;

  // ── Song-panel controls (back button, ghost / metronome / full-song toggles) ──
  let _returnToTitle: () => void = () => {};
  SongPanelControls.createSongPanelControls({
    dom: DomBag.pickDom(
      dom,
      'ghostToggle',
      'metronomeToggle',
      'loopToggle',
      'fullSongToggle',
      'songBack'
    ),
    practice: deps.practice,
    renderSongPanel,
    // Thunked so the placeholder-then-reassigned `returnToTitle` reads its
    // live binding at click time (after createPracticeFlow runs below).
    returnToTitle: () => _returnToTitle(),
  });

  // ── Boot — song-start button (▶ Practice) ──
  let _selectSong: any = null;
  BootSession.installSongStartButton(dom.songStart, {
    state: deps.state,
    practice: deps.practice,
    initAudio: deps.initAudio,
    showRunningUI: () => _introHintUi.showRunningUI(),
    initBgStars: deps.initBgStars,
    loop: deps.loop,
    alertAudioInitError: (e: unknown) => _introHintUi.alertAudioInitError(e),
    startPracticeSection: deps.startPracticeSection,
    songPanel: dom.songPanel,
  });

  // ── SelectSong ──
  _selectSong = SelectSong.createSelectSong({
    songs: deps.songs,
    state: deps.state,
    practice: deps.practice,
    dom: DomBag.pickDom(
      dom,
      'osmdContainer',
      'songTitle',
      'songComposer',
      'startScreen',
      'songPanel',
      'questDisplay'
    ),
    getCurrentSong: deps.getCurrentSong,
    setCurrentSong: deps.setCurrentSong,
    getOsmd: deps.getOsmd,
    setOsmd: deps.setOsmd,
    clearHighlights: deps.clearHighlights,
    t,
    loadPracticeProgress: deps.loadPracticeProgress,
    restoreSongSettings: () => {
      // Apply the just-selected song's remembered tempo / hand / mode
      // (P2-20). Returns undefined on the first play so select-song
      // defaults to guided.
      const song = deps.getCurrentSong() as { id?: string } | null;
      if (!song?.id) return undefined;
      const progress = deps.practice.progress ?? deps.loadPracticeProgress();
      const sp = PianoCore.getSongProgress(progress, song.id) as {
        lastSettings?: {
          mode?: string;
          tempoPct?: number;
          handFilter?: 'L' | 'R' | null;
          ghostOn?: boolean;
          metronomeOn?: boolean;
        };
      };
      const ls = sp.lastSettings;
      if (!ls) return undefined;
      const p = deps.practice as {
        mode: string;
        tempoPct?: number;
        handFilter?: 'L' | 'R' | null;
        ghostOn?: boolean;
        metronomeOn?: boolean;
      };
      if (ls.mode) p.mode = ls.mode;
      if (typeof ls.tempoPct === 'number') p.tempoPct = ls.tempoPct;
      if ('handFilter' in ls) p.handFilter = ls.handFilter ?? null;
      // A5: ゴースト/メトロノームも復元（練習トグル全体で「前回を覚えている」）。
      if (typeof ls.ghostOn === 'boolean') p.ghostOn = ls.ghostOn;
      if (typeof ls.metronomeOn === 'boolean') p.metronomeOn = ls.metronomeOn;
      return ls;
    },
    showRunningUI: () => _introHintUi.showRunningUI(),
    renderSongPanel: () => renderSongPanel(),
    initWebMIDI: () => {
      void deps.initWebMIDI();
    },
    loadCurrentScore: deps.loadCurrentScore,
    remoteLogEnabled: deps.remoteLogEnabled,
  });
  const selectSong = (songId: string) => {
    _selectSong.selectSong(songId);
    _journal.paintSectionBannerHint(songId);
  };

  // ── PracticeFlow — installed at construction time. returnToTitle is wired
  //   back into the song-panel-controls thunk via _returnToTitle assignment. ──
  const _practiceFlow = PracticeFlow.createPracticeFlow({
    dom: {
      ...DomBag.pickDom(
        dom,
        'ptbQuit',
        'ptbToggleOsmd',
        'ptbPause',
        'ptbRestart',
        'resQuit',
        'resRetry',
        'resNext',
        'sumClose',
        'homeBtn',
        'sumHome',
        'resHome',
        'practiceHud',
        'osmdContainer',
        'songPanel',
        'sectionResult',
        'sessionSummary',
        'hud',
        'questDisplay',
        'micMeter',
        'startScreen'
      ),
      resTryPlay: deps.byId('resTryPlay'),
      resRetrySlow: deps.byId('resRetrySlow'),
      resTempoShift: deps.byId('resTempoShift'),
    },
    practice: deps.practice,
    state: deps.state,
    midiState: deps.midiState,
    getCurrentSong: deps.getCurrentSong,
    startPracticeSection: deps.startPracticeSection,
    renderSongPanel,
    stopPracticeAudio: deps.stopPracticeAudio,
    releaseWakeLock: deps.releaseWakeLock,
    hideIntroHint: deps.hideIntroHint,
    stopMidiAutoRescan: deps.stopMidiAutoRescan,
    resetSession: deps.resetSession,
    pausePractice: deps.pausePractice,
    resumePractice: deps.resumePractice,
    isPracticePaused: deps.isPracticePaused,
    setShowScorePref: (visible: boolean) => {
      deps.prefs.showScore = visible;
      deps.savePrefs?.();
    },
    // J4/J6: recap + continue-button refresh on every return-to-title path.
    onReturnedToTitle,
    t,
  });
  _returnToTitle = _practiceFlow.returnToTitle;

  return {
    showHitChip,
    refreshIntroHint: () => _introHintUi.refreshIntroHint(),
    showRunningUI: () => _introHintUi.showRunningUI(),
    hideIntroHint: () => _introHintUi.hideIntroHint(),
    alertAudioInitError: (e: unknown) => _introHintUi.alertAudioInitError(e),
    renderResultCard: () => _resultCard.renderResultCard(),
    completePracticeSection: () => _resultCard.completePracticeSection(),
    renderSongPanel,
    selectSong,
    installPracticeSongButtons: () => {
      doc.querySelectorAll('.practice-song-btn').forEach((btn) => {
        btn.addEventListener('click', () => {
          const id = btn.getAttribute('data-song');
          if (id) selectSong(id);
        });
      });
    },
    returnToTitle: () => {
      _returnToTitle();
      // Refresh the title-screen mastery strip — progress may have
      // grown during the session that just ended.
      _journal.renderLibraryStrip();
      _songTiles.refresh();
      refreshFirstRun();
    },
    refreshJournal: () => {
      _journal.renderLibraryStrip();
      _songTiles.refresh();
      renderPianistBadge();
      refreshFirstRun();
      // J6: seed the continue button at boot (progress is loaded by now).
      renderContinueButton();
    },
    openJournal: (initialTab?: 'repertoire' | 'stamps' | 'calendar') => _journal.open(initialTab),
    closeJournal: () => _journal.close(),
    closePianistEditor: () => _pianistEditor.close(),
    isPianistEditorOpen: () => _pianistEditor.isOpen(),
    installStartButtons: () => {
      BootSession.installStartButton(dom.startBtn, {
        state: deps.state,
        practice: deps.practice,
        initAudio: deps.initAudio,
        showRunningUI: () => _introHintUi.showRunningUI(),
        initBgStars: deps.initBgStars,
        loop: deps.loop,
        alertAudioInitError: (e: unknown) => _introHintUi.alertAudioInitError(e),
      });
    },
  };
}
