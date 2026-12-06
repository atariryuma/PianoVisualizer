// Section result card — Phase 0d batch 10 extraction from legacy-app.js.
//
// Three cohesive functions covering "what happens after the kid finishes
// (or auto-finishes) a section":
//
//   • completePracticeSection() — called from the practice-tick's
//     section-complete grace timer. Stops audio, scores the run
//     (accPct / timingPct / durPct → stars), persists to per-song
//     progress, fires unlock gating (tempo / next section / streak),
//     records a daily streak entry, snapshots the result for re-render
//     on language change, then hands off to renderResultCard +
//     drawHistoryChart for visual presentation.
//
//   • renderResultCard() — paints the result modal from the cached
//     `practice._lastResult`. Idempotent — also called from the global
//     langchange listener so a JP↔EN flip while the card is visible
//     re-renders the localized strings without re-running scoring.
//
//   • drawHistoryChart(canvas, history) — line graph of the last 8
//     attempts' accuracy, with star halos for ≥3-star clears, current
//     value label, and a colored trend delta vs the previous run.

import { FULL_SONG_SECTION_ID } from '@piano/core';
import type { SectionFocus } from '@piano/core';
import type {
  ResultCard,
  ResultCardDeps,
  ResultCardSection,
  ResultSnapshot,
} from './result-card-types';
import { drawHistoryChart } from './result-card-charts';
import { createResultJudgeView } from './result-card-judge';

// Types and the chart painters moved to their own modules; importers and
// tests keep reaching them through this one.
export type * from './result-card-types';
export { drawErrorDistribution, drawHistoryChart } from './result-card-charts';

/** Sentinel `getStretchSongId()` returns at endgame (every touched song maxed
 *  out) so the stretch button routes to "add more songs" instead of vanishing
 *  — the old dead-end. Not a real song id; shell-ui intercepts it. */
export const ADD_SONG_SENTINEL = '__addsong';

/** Below this, a non-scored run reports no time at all. A section abandoned
 *  after a couple of seconds did not produce practice worth crediting, and
 *  "0s practised" is a worse answer than silence. */
const MIN_REPORTABLE_SECS = 5;

export function createResultCard(deps: ResultCardDeps): ResultCard {
  const judgeView = createResultJudgeView(deps);

  // The stat row to emphasise is the `.result-stat` ancestor of each value
  // span. Map a focus dimension to that row element.
  const focusRowFor = (dim: SectionFocus['focusDim']): HTMLElement | null => {
    const span =
      dim === 'accuracy'
        ? deps.dom.resAcc
        : dim === 'timing'
          ? deps.dom.resTiming
          : deps.dom.resDuration;
    return (span?.closest?.('.result-stat') as HTMLElement | null) ?? span?.parentElement ?? null;
  };

  /** Clear the coaching line + any row emphasis. Idempotent — called on
   *  every render so listen/guided/★3 cards never inherit a stale tip. */
  const clearFocus = (): void => {
    for (const dim of ['accuracy', 'timing', 'duration'] as const) {
      focusRowFor(dim)?.classList.remove('focus-row');
    }
    if (deps.dom.resFocus) {
      deps.dom.resFocus.textContent = '';
      deps.dom.resFocus.style.display = 'none';
    }
  };

  /** Headline: one big accuracy number + the combo. */
  /**
   * Show or hide every scored-run-only block at once.
   *
   * Marked in index.html with `.result-scored-only` rather than listed here, so
   * a new block added to the card is covered by construction. `.result-stat`
   * rows keep their own per-run logic (the duration row hides when there is no
   * duration score); this only decides whether the scored half of the card
   * exists at all.
   */
  const setScoredBlocksVisible = (show: boolean): void => {
    const card = deps.dom.resTitle.closest('#sectionResult') ?? document;
    card.querySelectorAll('.result-scored-only, .result-stat').forEach((el) => {
      (el as HTMLElement).style.display = show ? '' : 'none';
    });
  };

  const renderHeadline = (r: ResultSnapshot): void => {
    if (r.accPct != null) deps.dom.resAcc.textContent = r.accPct + '%';
    if (r.bestCombo != null) deps.dom.resCombo.textContent = String(r.bestCombo);
  };

  /**
   * Milestone chips. Celebration only — there is deliberately no negative
   * counterpart (banned-list: reward attempts and milestones, never shame).
   *
   * FULL COMBO (no miss and no wrong press: the combo never broke) and ALL
   * PERFECT (every note perfect) are the genre's own vocabulary and, like the
   * per-note verdicts, stay untranslated; NEW RECORD is self-referenced to the
   * child's own previous best, not to anyone else.
   */
  const renderBadges = (r: ResultSnapshot): void => {
    const host = deps.dom.resBadges;
    if (!host) return;
    host.textContent = '';
    if (r.mode !== 'rhythm') return;
    const t = r.judge;
    const hits = t ? t.perfect + t.great + t.good : 0;
    const chip = (cls: string, label: string): void => {
      const el = document.createElement('span');
      el.className = cls;
      el.textContent = label;
      host.appendChild(el);
    };
    if (t && hits > 0 && t.miss === 0) {
      // ALL PERFECT is about the notes, and stays true whatever else was
      // pressed. FULL COMBO is about the combo, which a wrong MIDI press breaks
      // without a MISS — so it needs no extra press either, or the badge sits
      // next to a "Best combo" far below the note count and contradicts it.
      if (t.great === 0 && t.good === 0) chip('badge-ap', 'ALL PERFECT');
      else if ((r.extraPresses ?? 0) === 0) chip('badge-fc', 'FULL COMBO');
    }
    if (r.accPct != null && r.priorBestPct != null && r.accPct > r.priorBestPct) {
      chip('badge-record', deps.t('resNewRecord'));
    }
  };

  /** Paint the strength + next-step line and tint the matching stat row. */
  const applyFocus = (focus: SectionFocus): void => {
    if (deps.dom.resFocus) {
      deps.dom.resFocus.textContent = focus.strengthKey
        ? deps.t('sectionFocusFmt', { s: deps.t(focus.strengthKey), f: deps.t(focus.focusKey) })
        : deps.t('sectionFocusNextFmt', { f: deps.t(focus.focusKey) });
      deps.dom.resFocus.style.display = '';
    }
    focusRowFor(focus.focusDim)?.classList.add('focus-row');
  };

  // ── Self-assessment (self-regulated-learning reflection) ──
  // One optional, non-persisted tap. The choice lives only in this closure
  // and resets per new result, so nothing is stored about the child's mood
  // (kid-initiated reflection, not surveillance). Listeners attach once.
  type FeelRating = 'tricky' | 'ok' | 'great';
  let selfAssessChoice: FeelRating | null = null;
  const feelButtons: Array<{ rating: FeelRating; el?: HTMLElement | null }> = [
    { rating: 'tricky', el: deps.dom.resFeelTricky },
    { rating: 'ok', el: deps.dom.resFeelOk },
    { rating: 'great', el: deps.dom.resFeelGreat },
  ];

  /** Which reply to show. The "Win" variants (which reference doing well)
   *  fire only on a scored run that actually cleared (★2+); every other path
   *  uses a reply that makes no score claim, so it's safe for guided/listen
   *  and never contradicts a kid who felt great on a low score. */
  const replyKeyFor = (rating: FeelRating, r: ResultSnapshot | null): string => {
    const cleared = r?.mode === 'rhythm' && (r?.stars ?? 0) >= 2;
    if (rating === 'tricky') return cleared ? 'selfAssessReplyTrickyWin' : 'selfAssessReplyTricky';
    if (rating === 'ok') return 'selfAssessReplyOk';
    return cleared ? 'selfAssessReplyGreatWin' : 'selfAssessReplyGreat';
  };

  /** Reset (new result) or re-paint (langchange) the self-assess block from
   *  the current closure choice + snapshot. Reads `selfAssessChoice` live. */
  const renderSelfAssess = (r: ResultSnapshot | null): void => {
    if (!deps.dom.resSelfAssess) return;
    deps.dom.resSelfAssess.style.display = '';
    for (const b of feelButtons) {
      b.el?.classList.toggle('chosen', b.rating === selfAssessChoice);
    }
    if (deps.dom.resFeelResult) {
      if (selfAssessChoice) {
        deps.dom.resFeelResult.textContent = deps.t(replyKeyFor(selfAssessChoice, r));
        deps.dom.resFeelResult.style.display = '';
      } else {
        deps.dom.resFeelResult.textContent = '';
        deps.dom.resFeelResult.style.display = 'none';
      }
    }
  };

  for (const b of feelButtons) {
    b.el?.addEventListener('click', () => {
      // Ignore taps on a stale/empty card.
      if (!deps.practice._lastResult) return;
      selfAssessChoice = b.rating;
      renderSelfAssess(deps.practice._lastResult);
    });
  }

  /** Paint the "retry with support" one-tap button from the snapshot.
   *  Shown only on a 0-star scored run (retryStrategy set). The CLICK is
   *  wired in practice-flow — this module publishes the strategy via
   *  dataset so a langchange re-render keeps label + behavior in sync. */
  const renderRetrySupport = (r: ResultSnapshot): void => {
    const btn = deps.dom.resRetrySlow as (HTMLElement & { dataset: DOMStringMap }) | null;
    if (!btn) return;
    const strat = r.mode === 'rhythm' ? (r.retryStrategy ?? null) : null;
    if (!strat) {
      btn.style.display = 'none';
      delete btn.dataset.strategy;
      delete btn.dataset.tempo;
      return;
    }
    btn.style.display = '';
    btn.dataset.strategy = strat;
    btn.dataset.tempo = r.retryTempo != null ? String(r.retryTempo) : '';
    btn.textContent =
      strat === 'slowTempo'
        ? deps.t('resRetrySlowFmt', { v: r.retryTempo ?? '' })
        : strat === 'oneHand'
          ? deps.t('resRetryOneHand')
          : deps.t('resRetryListen');
  };

  /** Speed trainer: on a CLEARED rhythm run below 100%, offer a one-tap
   *  "climb to the next tempo" button. planTempoStepUp gates on ★2+ (the same
   *  gate that unlocks the tier). Click is wired in practice-flow via
   *  dataset.tempo. Hidden for listen/guided and at the top of the ladder. */
  /**
   * The tempo ladder's one button, pointing whichever way the run earned.
   *
   * ★2+ climbs. ★1 offers the step DOWN — "you got through it, now own it" —
   * because a one-way ladder is the shape that looks most like teaching and
   * behaves least like it (`planTempoStepDown` carries the two reasons). The two
   * plans are mutually exclusive by star count, so ONE element with one handler
   * cannot contradict itself; two buttons could.
   *
   * ★0 belongs to the scaffold (`renderRetrySupport`), which can also change the
   * hand or the mode and escalates with how stuck the player is. When that is
   * already offering a tempo change, this stays out of the way rather than
   * putting two 🐢 buttons in one row.
   */
  const renderTempoShift = (r: ResultSnapshot): void => {
    const btn = deps.dom.resTempoShift as (HTMLElement & { dataset: DOMStringMap }) | null;
    if (!btn) return;
    let next: number | null = null;
    let key = 'resTempoUpFmt';
    if (r.mode === 'rhythm' && r.tempoPct != null) {
      const up = deps.planTempoStepUp?.(r.tempoPct, r.stars) ?? null;
      if (up != null) {
        next = up;
      } else if (r.retryStrategy !== 'slowTempo') {
        const down = deps.planTempoStepDown?.(r.tempoPct, r.stars) ?? null;
        if (down != null) {
          next = down;
          key = 'tempoDownBtnFmt';
        }
      }
    }
    if (next == null) {
      btn.style.display = 'none';
      delete btn.dataset.tempo;
      return;
    }
    btn.style.display = '';
    btn.dataset.tempo = String(next);
    btn.textContent = deps.t(key, { v: next });
  };

  /** Paint the stretch/"add more songs" button from getStretchSongId. A real
   *  song id → "try a stretch piece"; the ADD_SONG_SENTINEL → "add more songs"
   *  (endgame). Sets data-i18n too so a langchange keeps the right label. */
  const paintStretchButton = (): void => {
    const btn = deps.dom.resStretch;
    if (!btn) return;
    const stretchId = deps.getStretchSongId?.() ?? null;
    if (!stretchId) {
      btn.style.display = 'none';
      btn.dataset.songId = '';
      return;
    }
    btn.style.display = '';
    btn.dataset.songId = stretchId;
    const key = stretchId === ADD_SONG_SENTINEL ? 'stretchAddSong' : 'stretchBtn';
    btn.setAttribute('data-i18n', key);
    btn.textContent = deps.t(key);
  };

  /**
   * The fact line for a run that was never scored.
   *
   * A listen-through and a guided play-through produce no accuracy, no timing
   * and no stars — so the card had nothing true to report and, until the
   * `.result-scored-only` switch, leaked the HTML default "0 %" instead. What
   * they DO produce is practice time, which the app already banks into today's
   * minutes (`recordPracticeMinutes`, all modes) and never showed anywhere but
   * the journal. Reporting it here closes that loop: the run gets a real
   * outcome, framed as a credit — never a target, so there is nothing to fall
   * short of (banned-list: no goals, no shortfall copy).
   */
  const renderNoScoreFacts = (r: ResultSnapshot): void => {
    const el = deps.dom.resNoScoreFacts;
    if (!el) return;
    const secs = Math.round((r.minutes ?? 0) * 60);
    // Nothing credible to say about a run that lasted a moment (a section
    // skipped, an immediate quit) — say nothing rather than "0s".
    if (secs < MIN_REPORTABLE_SECS) {
      el.style.display = 'none';
      el.textContent = '';
      return;
    }
    const time =
      secs < 60
        ? deps.t('durSecFmt', { v: secs })
        : deps.t('durMinSecFmt', { m: Math.floor(secs / 60), s: secs % 60 });
    el.textContent = deps.t(r.mode === 'listen' ? 'listenTimeFmt' : 'guidedTimeFmt', { t: time });
    el.style.display = '';
  };

  function renderResultCard(): void {
    const r = deps.practice._lastResult;
    if (!r) return;
    const currentSong = deps.getCurrentSong();
    // Full-song listen has no per-section anchor — fall back to the
    // song title for the subtitle line.
    const secLookup = currentSong?.sections.find((s) => s.id === r.secId);
    if (!r.fullSong && !secLookup) return;

    if (r.mode === 'listen' || r.mode === 'guided') {
      let title: string;
      let msg: string;
      let subtitle: string;
      if (r.mode === 'guided') {
        title = deps.t('guidedCompleteTitle');
        msg = deps.t('guidedCompleteMsg');
      } else if (r.fullSong) {
        title = deps.t('listenedFullTitle');
        msg = deps.t('listenedFullMsg');
      } else {
        title = deps.t('listenedTitle');
        msg = deps.t('listenedMsg');
      }
      if (r.fullSong) {
        subtitle = currentSong ? deps.t(currentSong.titleKey) : '';
      } else {
        const s = secLookup as ResultCardSection;
        subtitle = deps.t(s.nameKey) + (s.isBoss ? ' 👑' : '');
      }
      deps.dom.resTitle.textContent = title;
      deps.dom.resSectionName.textContent = subtitle;
      deps.dom.resMsg.textContent = msg;
      deps.dom.resUnlock.textContent = '';
      clearFocus();
      judgeView.clear();
      // Hide EVERYTHING that only means something on a scored run — by marker,
      // not by enumeration. Listening is not a performance, so a card that says
      // "Pitch accuracy 0%" after a listen-through is both wrong and exactly the
      // kind of scold this app is built to avoid. It said that because the
      // branch listed the blocks it knew about (stars, stat rows, history) and
      // the headline was added later: an enumeration silently stops covering
      // the card the moment anyone adds to it. `.result-scored-only` in
      // index.html is now the single thing to remember.
      setScoredBlocksVisible(false);
      renderNoScoreFacts(r);
      if (r.mode === 'listen') {
        deps.dom.resNext.style.display = 'none';
        if (deps.dom.resTryPlay) deps.dom.resTryPlay.style.display = '';
      } else if (deps.dom.resTryPlay) {
        deps.dom.resTryPlay.style.display = 'none';
      }
      // Stretch button: handled per-mode in completePracticeSection
      // (the listen branch hides it; guided + rhythm set it via stretchId).
      if (deps.dom.resStretch) deps.dom.resStretch.style.display = 'none';
      renderRetrySupport(r); // hides — never shown for listen/guided
      renderTempoShift(r); // hides — never shown for listen/guided
      renderSelfAssess(r);
      return;
    }

    // Past this point we're in rhythm. `fullSong` here means the scored
    // 1曲チャレンジ (secId === FULL_SONG_SECTION_ID) — there is no real
    // section to look up, so the subtitle falls back to the song title.
    const sec = secLookup as ResultCardSection | undefined;
    setScoredBlocksVisible(true);
    if (deps.dom.resNoScoreFacts) deps.dom.resNoScoreFacts.style.display = 'none';
    document.querySelectorAll('#sectionResult .result-stat').forEach((el) => {
      (el as HTMLElement).style.display = '';
    });
    if (deps.dom.resTryPlay) deps.dom.resTryPlay.style.display = 'none';
    const tier = deps.resolveResultTier(r.stars);
    const escalatedZeroStar = r.stars === 0 && (r.zeroStarStreak ?? 0) >= 2;
    let titleKey = escalatedZeroStar ? 'tier0RetryTitle' : tier.titleKey;
    let msgKey = escalatedZeroStar ? 'tier0RetryMsg' : tier.msgKey;
    // Full-song clear (★1+) gets the milestone framing — the practice path's
    // endpoint is "played the whole song", not another section tier. 0★ keeps
    // the gentle tier0 / tough-section copy (no shame — banned-list).
    if (r.fullSong && r.stars >= 1) {
      titleKey = 'songClearTitle';
      msgKey = 'songClearMsg';
    }
    deps.dom.resTitle.textContent = deps.t(titleKey);
    deps.dom.resSectionName.textContent = r.fullSong
      ? currentSong
        ? '👑 ' + deps.t(currentSong.titleKey)
        : ''
      : deps.t((sec as ResultCardSection).nameKey) +
        ((sec as ResultCardSection).isBoss ? ' 👑' : '');
    deps.dom.resMsg.textContent = deps.t(msgKey);
    let unlockedMsg = '';
    if (r.unlockedTempo) {
      unlockedMsg += deps.t('tempoUnlockedFmt', { v: r.unlockedTempo });
    }
    if (r.streakDays) {
      unlockedMsg += deps.t('streakDaysFmt', { v: r.streakDays });
    }
    deps.dom.resUnlock.textContent = unlockedMsg.trim();

    // Knowledge-of-Performance coaching: one strength + one next step, with
    // the weak stat row tinted. Absent on ★3 (focus is null) — a clean run
    // celebrates rather than gets coached (faded feedback).
    clearFocus();
    if (r.focus) applyFocus(r.focus);

    // Headline first (one number), then the milestone chips, then the per-note
    // breakdown. The deviation analysis lives in the disclosure renderJudge
    // paints into.
    renderHeadline(r);
    renderBadges(r);
    judgeView.render(r);

    renderRetrySupport(r);
    renderTempoShift(r);
    renderSelfAssess(r);
  }

  function completePracticeSection(): void {
    // New attempt → clear any prior self-assessment so the reflection prompt
    // starts fresh (the renderResultCard calls below repaint it).
    selfAssessChoice = null;
    deps.practice.enabled = false;
    deps.stopPracticeAudio();
    deps.releaseWakeLock();
    deps.practice.pendingHolds.clear();

    const currentSong = deps.getCurrentSong();
    if (!currentSong) {
      deps.practice._completing = false;
      return;
    }
    // Defensive: sections[] may be empty if loadCurrentScore hasn't
    // resolved yet, or if practice.sectionIdx drifted out of range
    // (e.g. result-card fired between selectSong and loadCurrentScore).
    // Without this guard the legacy code threw "Cannot read .id of
    // undefined" at runtime — the dev-mode benchmark caught it.
    const sec = currentSong.sections[deps.practice.sectionIdx];
    if (!sec) {
      deps.practice._completing = false;
      return;
    }
    // Practice-minute tracking — all modes (listening time is practice time
    // too). Lifetime-accumulating only; never a goal, never a shortfall.
    const attemptMinutes = deps.recordPracticeMinutes?.() ?? 0;
    const isFullSong = deps.practice.mode === 'listen' && deps.practice.fullSongMode;

    // Listen mode: no scoring, no progress mutation, no unlocks. Hide
    // all score rows/stars and offer a "Try playing" button that
    // switches the kid into Guided on the same section — natural
    // pedagogical flow. Full-song listen takes the same branch but
    // stamps `fullSong: true` so renderResultCard swaps to the
    // "曲を聴き終わりました" copy.
    if (deps.practice.mode === 'listen') {
      // [DIAG-FULLSONG] Capture the moment the listen completion
      // fires, including whether fullSongMode is still set after
      // result-card display. The legacy code does NOT clear
      // fullSongMode here — the log will show that flag persisting
      // into the next selectSong.
      if (deps.remoteLogEnabled) {
        console.log(
          '[DIAG-FULLSONG] completePracticeSection listen ' +
            JSON.stringify({
              secId: sec.id,
              fullSong: isFullSong,
              practiceMode: deps.practice.mode,
              fullSongMode: deps.practice.fullSongMode,
              practiceEnabled: deps.practice.enabled,
            })
        );
      }
      deps.practice._lastResult = {
        mode: 'listen',
        secId: sec.id,
        fullSong: isFullSong,
        minutes: attemptMinutes,
        stars: 0,
        unlockedTempo: null,
        streakDays: null,
      };
      // Listen-mode also fires the attempt hook so lifetime/streak
      // stamps tick after a listen-through.
      if (deps.onSectionAttemptDone) {
        deps.onSectionAttemptDone({
          songId: currentSong.id,
          sectionId: sec.id,
          stars: 0,
          accPct: 0,
          tempoPct: deps.practice.tempoPct,
          sectionBestCombo: 0,
          isListenMode: true,
          priorStars: 0,
          priorBestPct: 0,
        });
      }
      // Bug fix (2026-05-08): clear fullSongMode after a fullSong
      // listen completes so the toggle doesn't carry into the next
      // selectSong. Without this, the next song's startPracticeSection
      // saw stale `fullSongMode: true`, called buildFullSongNotes()
      // which returned empty for some songs, and completePracticeSection
      // re-fired immediately on a 0-note timeline. Diagnostic log
      // (server.log [DIAG-FULLSONG]) confirmed this race in the wild.
      if (isFullSong) {
        deps.practice.fullSongMode = false;
      }
      renderResultCard();
      deps.dom.sectionResult.classList.add('visible');
      deps.practice._completing = false;
      return;
    }

    if (deps.practice.mode === 'guided') {
      // Guided full-song run（1曲チャレンジのガイド練習） — subtitle は曲名、
      // Next は非表示（全曲を弾き終えた後に「次のパート」は無い）。
      const isFullSongGuided = !!deps.practice.fullSongMode;
      deps.practice._lastResult = {
        mode: 'guided',
        secId: isFullSongGuided ? FULL_SONG_SECTION_ID : sec.id,
        fullSong: isFullSongGuided,
        minutes: attemptMinutes,
        stars: 0,
        unlockedTempo: null,
        streakDays: null,
      };
      renderResultCard();
      // F1: 実 section id に統一（rhythm 側と同じ理由）。currentSong 未取得時は
      // 静的リストにフォールバック。
      const realSectionIds = deps.getCurrentSong()?.sections.map((s) => s.id) ?? deps.sectionIds;
      const nextIdx = realSectionIds.indexOf(sec.id) + 1;
      // No unlock check — every section is playable from the start, so "is
      // there a next one" is the whole question.
      const hasNext = !isFullSongGuided && nextIdx > 0 && nextIdx < realSectionIds.length;
      deps.dom.resNext.style.display = hasNext ? '' : 'none';
      paintStretchButton();
      deps.dom.sectionResult.classList.add('visible');
      deps.practice._completing = false;
      return;
    }

    const total = deps.practice._sectionTargetCount || 0;
    const accPct = total > 0 ? Math.round((deps.practice.hits / total) * 100) : 0;
    const timingPct =
      deps.practice.hits > 0
        ? Math.round((deps.practice.timingScoreSum / deps.practice.hits) * 100)
        : 0;
    const durPct =
      deps.practice.durationScoredCount > 0
        ? Math.round((deps.practice.durationScoreSum / deps.practice.durationScoredCount) * 100)
        : null;
    const stars = deps.computeStars(accPct, timingPct, durPct);

    // Scored full-song run（1曲チャレンジ）: stars/bestPct/history persist
    // under the reserved FULL_SONG_SECTION_ID pseudo-section, so seals and
    // whole-song stamp predicates (which walk real section IDs) stay intact.
    const isFullSongRun = !!deps.practice.fullSongMode;
    const progressKey = isFullSongRun ? FULL_SONG_SECTION_ID : sec.id;

    // Save to progress (per-song)
    const sp = deps.songProg();
    const prog = sp.sections[progressKey] || { stars: 0, bestPct: 0 };
    // Capture pre-attempt values before the overwrites below so the
    // improvement-based stamp predicates can compare against them.
    const priorStars = prog.stars;
    const priorBestPct = prog.bestPct;
    if (stars > prog.stars) prog.stars = stars;
    if (accPct > prog.bestPct) prog.bestPct = accPct;
    // J3: persist the section's lifetime-best combo (non-decreasing) so the
    // journal can show a self-best combo per song — the rhythm-game headline
    // metric that was previously computed then thrown away.
    if (deps.practice.sectionBestCombo > (prog.bestCombo ?? 0)) {
      prog.bestCombo = deps.practice.sectionBestCombo;
    }
    sp.sections[progressKey] = prog;

    deps.recordPracticeDay();

    // Decide which unlocks fire (pure, in @piano/core), then persist.
    // The result is the *facts* (which tempo / which section / streak
    // count) so renderResultCard can re-build the localized message
    // on language change without re-running the gating logic.
    const sectionNameKeys: Record<string, string> = {};
    for (const s of currentSong.sections) sectionNameKeys[s.id] = s.nameKey;
    // Use the song's REAL section IDs, not the hardcoded A1/B/A2 (`deps.
    // sectionIds`). A 1-section song otherwise unlocks a phantom next section
    // ('B'), surfacing a bogus "Next →" button after its only section.
    const realSectionIds = currentSong.sections.map((s) => s.id);
    // 1曲チャレンジは progressKey='__full' で渡す — realSectionIds に無い ID
    // なので「次のセクション解錠」は発火せず、★2+ のテンポ解錠だけが効く
    // （通しでも速さの階段は登れる）。
    // The ladder is the SECTION's, so the unlock is read and written on the
    // section that was just played. Song-level was the bug: Für Elise reached
    // 100 % entirely on A1 and then opened full speed for B, which sat at ★1 —
    // the gate existed but never stood between the player and the passage that
    // needed it.
    const secProgress = sp.sections[progressKey];
    const unlocks = deps.computeUnlocks({
      stars,
      tempoPct: deps.practice.tempoPct,
      sectionId: progressKey,
      unlockedTempos: deps.sectionTempoUnlocks(secProgress),
      streakCount: deps.practice.progress?.streakCount ?? 0,
    });
    const { unlockedTempo, streakDays } = unlocks;
    if (unlockedTempo != null && secProgress) {
      if (!secProgress.unlockedTempos) secProgress.unlockedTempos = {};
      secProgress.unlockedTempos[String(unlockedTempo)] = true;
    }

    if (!sp.history[progressKey]) sp.history[progressKey] = [];
    const histArr = sp.history[progressKey];
    histArr.push({
      d: Date.now(),
      a: accPct,
      t: timingPct,
      s: stars,
      tempoPct: deps.practice.tempoPct,
      judge: deps.getJudgeStrictness?.(),
    });
    if (histArr.length > 8) histArr.shift();
    const sectionHistory = histArr;

    deps.savePracticeProgress();

    // Fire after persist so any downstream evaluation sees the latest progress.
    if (deps.onSectionAttemptDone) {
      deps.onSectionAttemptDone({
        songId: currentSong.id,
        sectionId: progressKey,
        stars,
        accPct,
        tempoPct: deps.practice.tempoPct,
        sectionBestCombo: deps.practice.sectionBestCombo,
        isListenMode: false,
        priorStars,
        priorBestPct,
      });
    }

    // Count trailing 0-star attempts (including this one) so the
    // renderer can escalate to gentler tier0 copy after 2+ consecutive.
    let zeroStarStreak = 0;
    for (let i = histArr.length - 1; i >= 0; i--) {
      if ((histArr[i]?.s ?? 1) === 0) zeroStarStreak++;
      else break;
    }

    // "Retry with support" one-tap: on a 0-star run, offer the scaffold
    // strategy right on the card (previously the kid had to go back to
    // the song panel to find the pre-flight nudge). Strategy escalates
    // with struggle depth via planSectionScaffold; slow-tempo resolves to
    // the slowest unlocked tier (50/60 are always open), and falls back
    // sideways when it can't apply (already slowest / already one-handed).
    let retryStrategy: 'listen' | 'oneHand' | 'slowTempo' | null = null;
    let retryTempo: number | null = null;
    if (stars === 0 && deps.planSectionScaffold) {
      const plan = deps.planSectionScaffold(histArr.map((h) => ({ a: h.a ?? 0, s: h.s ?? 0 })));
      retryStrategy = plan.strategy;
      if (retryStrategy === 'slowTempo') {
        const unlockedTiers = deps.sectionTempoUnlocks(sp.sections[progressKey]);
        const slowest = (deps.tempoTiers ?? []).find((t) => unlockedTiers[String(t)] === true);
        if (slowest != null && slowest < deps.practice.tempoPct) {
          retryTempo = slowest;
        } else {
          retryStrategy = 'oneHand'; // already at the slowest tempo
        }
      }
      if (retryStrategy === 'oneHand' && deps.practice.handFilter) {
        retryStrategy = 'listen'; // already one-handed — suggest hearing it
      }
    }

    deps.practice._lastResult = {
      mode: deps.practice.mode,
      secId: progressKey,
      fullSong: isFullSongRun,
      stars,
      unlockedTempo,
      streakDays,
      zeroStarStreak,
      focus: deps.pickSectionFocus(accPct, timingPct, durPct, stars),
      retryStrategy,
      retryTempo,
      tempoPct: deps.practice.tempoPct,
      // COPY, not a reference: the next section start zeroes practice.judge in
      // place, which would otherwise blank the breakdown behind a langchange
      // re-render of a card that's still on screen.
      judge: deps.practice.judge ? { ...deps.practice.judge } : null,
      accPct,
      bestCombo: deps.practice.sectionBestCombo,
      extraPresses: deps.practice.extraPresses ?? 0,
      priorBestPct,
      judgeStrictness: deps.getJudgeStrictness(),
      judgeInputExact: deps.isExactInput(),
    };
    renderResultCard();
    deps.dom.resStars.innerHTML = '';
    for (let i = 0; i < 3; i++) {
      const span = document.createElement('span');
      span.textContent = '★';
      if (i >= stars) span.className = 'empty';
      deps.dom.resStars.appendChild(span);
    }
    // resAcc / resCombo are painted by renderHeadline from the snapshot, so a
    // langchange re-render restores them instead of relying on leftover text.
    deps.dom.resTiming.textContent = timingPct + '%';
    if (durPct == null) {
      if (deps.dom.resDurationRow) deps.dom.resDurationRow.style.display = 'none';
    } else {
      if (deps.dom.resDurationRow) deps.dom.resDurationRow.style.display = '';
      deps.dom.resDuration.textContent = durPct + '%';
    }
    // 誤打の事実行（A4 マッシュ耐性の可視化側）— rhythm のみカウントされ、
    // 0 なら行ごと非表示。数字そのものがフィードバックで、赤も説教もなし。
    const extraPresses = deps.practice.extraPresses ?? 0;
    if (deps.dom.resExtraRow) {
      deps.dom.resExtraRow.style.display = extraPresses > 0 ? '' : 'none';
      if (deps.dom.resExtra) deps.dom.resExtra.textContent = String(extraPresses);
    }

    // F1: 解錠書き込み側（computeUnlocks）は realSectionIds を使うのに、この
    // Next 可視判定だけ静的 deps.sectionIds(['A1','B','A2'])に取り残されていた。
    // 実 section id（上で算出済み realSectionIds）に統一（将来 id 変更で崩れる痕跡）。
    // 1曲チャレンジ（progressKey='__full'）は indexOf=-1 → nextIdx=0 → 非表示。
    const nextIdx = realSectionIds.indexOf(progressKey) + 1;
    const hasNext = nextIdx > 0 && nextIdx < realSectionIds.length;
    deps.dom.resNext.style.display = hasNext ? '' : 'none';

    paintStretchButton();

    // Big celebration. A full-song clear (★1+) is the practice path's
    // summit — always gets the golden-burst treatment regardless of tier
    // (milestone celebration, not performance-contingent gating).
    if (isFullSongRun && stars >= 1) {
      deps.effectGoldenBurst();
      deps.effectFlowerBurst();
      deps.effectStarShower(10);
      // The one live-adjacent milestone that gets audio: a full-song clear is
      // the summit of the practice path. A short piano fanfare on the result
      // screen (not during play) — fills the MIDI/headphone silence without
      // adding gameplay SE.
      deps.playSongClear?.();
    } else if (stars >= 3) {
      deps.effectGoldenBurst();
      deps.effectStarShower(8);
    } else if (stars >= 2) {
      deps.effectFlowerBurst();
      deps.effectStarShower(5);
    } else if (stars >= 1) {
      deps.effectStarShower(3);
    }

    // グラフ canvas は幅を clientWidth で実測するので、カードを可視化した
    // 「後」に描く。display:none のまま描くと clientWidth=0 → 280px 固定になり、
    // モーダル内容幅(~312px)より狭いグラフが残って「幅が合わない」に見えていた。
    const showHistory = sectionHistory.length >= 2 && !!deps.dom.resHistoryWrap;
    if (deps.dom.resHistoryWrap) {
      deps.dom.resHistoryWrap.classList.toggle('hidden', !showHistory);
    }

    deps.dom.sectionResult.classList.add('visible');
    if (showHistory) {
      drawHistoryChart(deps, deps.dom.resHistoryChart, sectionHistory);
    }
    deps.practice._completing = false;
  }

  return { renderResultCard, completePracticeSection };
}
