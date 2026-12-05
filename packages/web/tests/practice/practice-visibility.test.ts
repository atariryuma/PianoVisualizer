import { describe, expect, it, vi } from 'vitest';
import { createPracticeVisibilityController } from '../../src/practice/practice-visibility';

describe('createPracticeVisibilityController', () => {
  it('freezes practice time and pauses a started Transport on hidden', () => {
    const practice = { enabled: true, startAudioTime: 2 };
    const pause = vi.fn();
    const log = vi.fn();
    const ctrl = createPracticeVisibilityController({
      practice,
      getTone: () => ({
        context: { currentTime: 12 },
        Transport: { state: 'started', pause },
      }),
      log,
    });

    ctrl.onHidden();

    expect(pause).toHaveBeenCalledOnce();
    expect(log.mock.calls[0][0]).toContain('[PRACTICE-VISIBILITY] hidden freeze');
    expect(log.mock.calls[0][0]).toContain('"elapsedMs":10000');
  });

  it('resumes Transport from the same musical elapsed time', () => {
    const practice = {
      enabled: true,
      startAudioTime: 2,
      _cursorScanIdx: 8,
      _lastCursorNoteIdx: 8,
    };
    let now = 12;
    const start = vi.fn();
    const ctrl = createPracticeVisibilityController({
      practice,
      getTone: () => ({
        context: { currentTime: now },
        Transport: { state: 'started', pause: vi.fn(), start },
      }),
      log: vi.fn(),
    });

    ctrl.onHidden(); // elapsed = 10s
    now = 42;
    ctrl.onVisible();

    expect(practice.startAudioTime).toBeCloseTo(32.05, 5);
    expect(start).toHaveBeenCalledWith(42.05);
    expect(practice._cursorScanIdx).toBe(8);
  });

  it('does nothing when practice is inactive', () => {
    const pause = vi.fn();
    const start = vi.fn();
    const practice = { enabled: false, startAudioTime: 2 };
    const ctrl = createPracticeVisibilityController({
      practice,
      getTone: () => ({
        context: { currentTime: 12 },
        Transport: { state: 'started', pause, start },
      }),
      log: vi.fn(),
    });

    ctrl.onHidden();
    ctrl.onVisible();

    expect(pause).not.toHaveBeenCalled();
    expect(start).not.toHaveBeenCalled();
    expect(practice.startAudioTime).toBe(2);
  });

  // Production-log scenario pin — server.log 2026-05-10 11:36:14 / 11:36:25:
  //   [PRACTICE-VISIBILITY] hidden freeze {"elapsedMs":4858,"transportWasStarted":true}
  //   [PRACTICE-VISIBILITY] visible resume {"elapsedMs":4858,"leadMs":50,"transportResumed":true}
  // i.e. the user backgrounded the tab 4.858s into practice, came back ~11s
  // later, and Tone.Transport resumed gap-free at the same musical position.
  // Regression-blocks anyone shortening or scaling the freeze window.
  it('pins the real-world 11s background scenario (elapsed=4858ms, leadMs=50)', () => {
    const practice = {
      enabled: true,
      startAudioTime: 0,
      _cursorScanIdx: 12,
      _lastCursorNoteIdx: 12,
    };
    let now = 4.858; // 4858ms of practice elapsed
    const pause = vi.fn();
    const start = vi.fn();
    const log = vi.fn();
    const ctrl = createPracticeVisibilityController({
      practice,
      getTone: () => ({
        context: { currentTime: now },
        Transport: { state: 'started', pause, start },
      }),
      log,
    });

    ctrl.onHidden();
    // Tone keeps advancing while the tab is hidden — 11.04s later.
    now = 4.858 + 11.04;
    ctrl.onVisible();

    // Elapsed musical time preserved across the background trip.
    expect(log.mock.calls[0][0]).toContain('"elapsedMs":4858');
    expect(log.mock.calls[1][0]).toContain('"elapsedMs":4858');
    expect(log.mock.calls[1][0]).toContain('"leadMs":50');
    expect(log.mock.calls[1][0]).toContain('"transportResumed":true');
    // startAudioTime rebased so practiceElapsedMs() returns ~4.858s again
    // (modulo the 50ms lead so Transport.start has scheduling headroom).
    expect(practice.startAudioTime).toBeCloseTo(now + 0.05 - 4.858, 5);
    expect(start).toHaveBeenCalledOnce();
  });

  // ─── resume rewind（A1 — 業界標準の resume runway）─────────────────

  it('rewinds the clock + Transport by getResumeRewindMs on resume (rhythm)', () => {
    const practice = {
      enabled: true,
      startAudioTime: 0,
      mode: 'rhythm',
      laneDrawFromIdx: 14,
      _cursorScanIdx: 12,
      _lastCursorNoteIdx: 12,
    };
    let now = 10; // 10s elapsed
    const start = vi.fn();
    const transport: {
      state: string;
      pause: () => void;
      start: (t?: number) => void;
      seconds: number;
    } = { state: 'started', pause: vi.fn(), start, seconds: 10 };
    const ctrl = createPracticeVisibilityController({
      practice,
      getTone: () => ({ context: { currentTime: now }, Transport: transport }),
      getResumeRewindMs: () => 2000,
      log: vi.fn(),
    });

    ctrl.pause();
    now = 20;
    ctrl.resume();

    // Elapsed rebased to 10s − 2s = 8s; Transport seeked back in lockstep.
    expect(practice.startAudioTime).toBeCloseTo(20.05 - 8, 5);
    expect(transport.seconds).toBeCloseTo(8, 5);
    expect(start).toHaveBeenCalledWith(20.05);
    // 前進専用の償却カーソルは全リセット（巻き戻し区間を再走査させる）。
    expect(practice.laneDrawFromIdx).toBe(0);
    expect(practice._cursorScanIdx).toBe(0);
    expect(practice._lastCursorNoteIdx).toBe(-1);
  });

  it('never rewinds guided (the notes wait — no runway needed)', () => {
    const practice = {
      enabled: true,
      startAudioTime: 0,
      mode: 'guided',
      laneDrawFromIdx: 6,
      _cursorScanIdx: 5,
      _lastCursorNoteIdx: 5,
    };
    let now = 10;
    const transport = { state: 'started', pause: vi.fn(), start: vi.fn(), seconds: 10 };
    const ctrl = createPracticeVisibilityController({
      practice,
      getTone: () => ({ context: { currentTime: now }, Transport: transport }),
      getResumeRewindMs: () => 2000,
      log: vi.fn(),
    });

    ctrl.pause();
    now = 20;
    ctrl.resume();

    expect(practice.startAudioTime).toBeCloseTo(20.05 - 10, 5);
    expect(transport.seconds).toBe(10);
    expect(practice.laneDrawFromIdx).toBe(6);
  });

  it('clamps the rewind at 0 elapsed (pause during count-in)', () => {
    const practice = { enabled: true, startAudioTime: 0, mode: 'rhythm' };
    let now = 0.5; // 500ms in — less than the rewind
    const transport = { state: 'started', pause: vi.fn(), start: vi.fn(), seconds: 0.5 };
    const ctrl = createPracticeVisibilityController({
      practice,
      getTone: () => ({ context: { currentTime: now }, Transport: transport }),
      getResumeRewindMs: () => 2000,
      log: vi.fn(),
    });

    ctrl.pause();
    now = 5;
    ctrl.resume();

    // elapsed 0.5s − min(0.5s, 2s) = 0 → restart from the very beginning.
    expect(practice.startAudioTime).toBeCloseTo(5.05, 5);
    expect(transport.seconds).toBe(0);
  });

  // ─── explicit pause / resume (P1-6 settings-panel, P2-13 ⏸) ────────

  it('pause() freezes + sets practice.paused; resume() rebases + clears it', () => {
    const practice = { enabled: true, startAudioTime: 2, paused: false };
    const pause = vi.fn();
    const start = vi.fn();
    let now = 12;
    const ctrl = createPracticeVisibilityController({
      practice,
      getTone: () => ({
        context: { currentTime: now },
        Transport: { state: 'started', pause, start },
      }),
      log: vi.fn(),
    });

    ctrl.pause();
    expect(practice.paused).toBe(true);
    expect(ctrl.isPaused()).toBe(true);
    expect(pause).toHaveBeenCalledOnce(); // Transport paused

    now = 42;
    ctrl.resume();
    expect(practice.paused).toBe(false);
    expect(ctrl.isPaused()).toBe(false);
    expect(practice.startAudioTime).toBeCloseTo(32.05, 5); // elapsed 10s preserved
    expect(start).toHaveBeenCalledOnce();
  });

  it('pause() freezes the elapsed clock (_frozenRealElapsedMs) so the lane cannot advance; resume() clears it', () => {
    // 両バグ（ノーツ消失・設定で止まらない）の根治点: ポーズ中は
    // practiceRealElapsedMs が読む _frozenRealElapsedMs に凍結値が入り、
    // AudioContext クロックが進み続けてもレーン/カーソル/laneDrawFromIdx が
    // 前進しない。resume で null に戻り、rebase 済みクロックから継続する。
    const practice: {
      enabled: boolean;
      startAudioTime: number;
      paused: boolean;
      _frozenRealElapsedMs?: number | null;
    } = { enabled: true, startAudioTime: 2, paused: false };
    let now = 12;
    const ctrl = createPracticeVisibilityController({
      practice,
      getTone: () => ({
        context: { currentTime: now },
        Transport: { state: 'started', pause: vi.fn(), start: vi.fn() },
      }),
      log: vi.fn(),
    });

    ctrl.pause();
    expect(practice._frozenRealElapsedMs).toBe(10000); // (12-2)s → 10000ms
    // クロックが進んでも凍結値は動かない（レーンが流れない）。
    now = 99;
    expect(practice._frozenRealElapsedMs).toBe(10000);

    ctrl.resume();
    expect(practice._frozenRealElapsedMs).toBeNull(); // 解凍
  });

  it('does NOT freeze before the timeline starts (startAudioTime in the future / sentinel)', () => {
    // P2: `await Tone.start()` 前・開始リード中・センチネル(PRE_AUDIO_ANCHOR_SEC)
    // では startAudioTime が nowSec より未来。ここで freeze すると elapsed=0 の
    // 偽スナップショットを掴み、await 解決後に Transport が起動して音だけ進み
    // 視覚が 0 に凍る恒常デシンクになる。タイムライン未開始なら freeze しない。
    const practice: {
      enabled: boolean;
      startAudioTime: number;
      _frozenRealElapsedMs?: number | null;
    } = { enabled: true, startAudioTime: Number.MAX_SAFE_INTEGER };
    const pause = vi.fn();
    const ctrl = createPracticeVisibilityController({
      practice,
      getTone: () => ({ context: { currentTime: 5 }, Transport: { state: 'started', pause } }),
      log: vi.fn(),
    });

    ctrl.onHidden(); // 開始直後（センチネル窓）に背面化
    expect(practice._frozenRealElapsedMs ?? null).toBeNull(); // 凍結しない
    expect(pause).not.toHaveBeenCalled(); // Transport も触らない
    expect(practice.startAudioTime).toBe(Number.MAX_SAFE_INTEGER); // クロック不変

    // 復帰しても thaw は frozen 無しで no-op（リベースしない）。
    ctrl.onVisible();
    expect(practice.startAudioTime).toBe(Number.MAX_SAFE_INTEGER);
  });

  it('a tab refocus during an explicit pause does NOT resume', () => {
    const practice = { enabled: true, startAudioTime: 2, paused: false };
    const start = vi.fn();
    const ctrl = createPracticeVisibilityController({
      practice,
      getTone: () => ({
        context: { currentTime: 12 },
        Transport: { state: 'started', pause: vi.fn(), start },
      }),
      log: vi.fn(),
    });

    ctrl.pause(); // settings panel opens
    ctrl.onVisible(); // tab refocus while the panel is still up
    expect(practice.paused).toBe(true); // still paused
    expect(start).not.toHaveBeenCalled(); // Transport NOT resumed

    ctrl.resume(); // panel closes
    expect(practice.paused).toBe(false);
    expect(start).toHaveBeenCalledOnce();
  });

  it('pause() no-ops when practice is not active (settings opened on title)', () => {
    // Opening the settings panel on the title / song-panel / result card
    // (practice inactive) must not set stray paused / hold state.
    const practice = { enabled: false, startAudioTime: 2, paused: false };
    const pauseSpy = vi.fn();
    const ctrl = createPracticeVisibilityController({
      practice,
      getTone: () => ({
        context: { currentTime: 12 },
        Transport: { state: 'stopped', pause: pauseSpy, start: vi.fn() },
      }),
      log: vi.fn(),
    });
    ctrl.pause();
    expect(practice.paused).toBe(false);
    expect(ctrl.isPaused()).toBe(false);
    expect(pauseSpy).not.toHaveBeenCalled();
    // And a subsequent resume() is a harmless no-op.
    ctrl.resume();
    expect(practice.paused).toBe(false);
  });

  it('pause() is idempotent (double-open guard)', () => {
    const practice = { enabled: true, startAudioTime: 2, paused: false };
    const pause = vi.fn();
    const ctrl = createPracticeVisibilityController({
      practice,
      getTone: () => ({
        context: { currentTime: 12 },
        Transport: { state: 'started', pause, start: vi.fn() },
      }),
      log: vi.fn(),
    });
    ctrl.pause();
    ctrl.pause();
    expect(pause).toHaveBeenCalledOnce(); // second pause is a no-op
  });
});

// ─── enabled ガード（2026-07-19 再入ライフサイクル監査 発見3/4） ───

describe('createPracticeVisibilityController — セッション終了後の stale 凍結', () => {
  it('凍結中に practice が無効化されたら、復帰時にクロックを触らず凍結を破棄する', () => {
    // 再現列: タブ非表示で freeze → 背面で 600ms 完了タイマーが発火して
    // enabled=false → タブ復帰。ここで stale な凍結時刻でリベースすると
    // 次セッションの startAudioTime が破壊される。
    const practice = { enabled: true, startAudioTime: 2 };
    let now = 12;
    const start = vi.fn();
    const ctrl = createPracticeVisibilityController({
      practice,
      getTone: () => ({
        context: { currentTime: now },
        Transport: { state: 'started', pause: vi.fn(), start },
      }),
      log: vi.fn(),
    });
    ctrl.onHidden(); // freeze (elapsed=10s)
    practice.enabled = false; // 背面で完了
    now = 42;
    ctrl.onVisible();
    expect(practice.startAudioTime).toBe(2); // クロック不変
    expect(start).not.toHaveBeenCalled(); // 空 Transport を再開しない
  });

  it('明示ポーズ後に無効化されても resume() でラッチと凍結が確実に消える', () => {
    const practice = { enabled: true, startAudioTime: 2, paused: false };
    const start = vi.fn();
    const ctrl = createPracticeVisibilityController({
      practice,
      getTone: () => ({
        context: { currentTime: 12 },
        Transport: { state: 'started', pause: vi.fn(), start },
      }),
      log: vi.fn(),
    });
    ctrl.pause();
    expect(ctrl.isPaused()).toBe(true);
    practice.enabled = false; // 猶予タイマー発火で完了した想定
    ctrl.resume();
    expect(ctrl.isPaused()).toBe(false);
    expect(practice.paused).toBe(false);
    expect(practice.startAudioTime).toBe(2);
    expect(start).not.toHaveBeenCalled();
    // ラッチが消えているので次セッションの pause は普通に効く
    practice.enabled = true;
    ctrl.pause();
    expect(ctrl.isPaused()).toBe(true);
  });
});
