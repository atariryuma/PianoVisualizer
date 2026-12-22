// Song-panel renderer — Phase 0d batch 7d extraction from legacy-app.js.
//
// Pure-ish render function: takes the live practice/song state via the
// deps bag and rebuilds every dynamic element of the song-panel modal:
//   • Title + composer header (re-pulled from i18n on every call so a
//     `langchange` event mid-panel-visible doesn't strand stale text)
//   • Streak count + 7-day streak calendar
//   • BPM hint (♩ = source-bpm → effective-after-tempo%)
//   • Tempo row (60 / 75 / 90 / 100 — locked-by-progress + locked-to-100
//     in full-song listen)
//   • Section list (with stars / lock icons / ❌ load-error / ⏳ loading
//     placeholder; click on an unlocked row sets `practice.sectionIdx`)
//   • Mode + hand picker active-state highlight
//   • Ghost / metronome / full-song toggle visibility (mode-conditional)
//   • Section-list dim-out in full-song listen
//   • Start button copy ("Start practice" / "Start listening")
//
// Sibling module: `song-panel-controls.ts` owns the click handlers for
// hand row / mode row / ghost / metronome / full-song / songBack. The
// renderer is called whenever the controls flip a flag, plus on every
// langchange event and after sectionIdx mutations from the result-card.

import {
  computeFullSongChallenge,
  isFixedTempoMode,
  planSectionScaffold,
  pickPracticeTarget,
  sectionTempoUnlocks,
} from '@piano/core';
import type { Lang, PracticeMode } from '@piano/core';
import { iconHtml } from '../ui/icons';

/** Per-song progress slice the renderer reads. */
export interface SongPanelProgress {
  sections: Record<
    string,
    { stars?: number; bestPct?: number; unlockedTempos?: Record<string, boolean> } | undefined
  >;
  history?: Record<string, unknown>;
}

/** Practice slice the renderer reads + writes (tempo + section idx
 *  inside inner click handlers). */
export interface SongPanelPracticeRef {
  progress: { streakCount?: number; bestStreak?: number; streakDays: string[] } | null;
  tempoPct: number;
  mode: PracticeMode;
  fullSongMode: boolean;
  sectionIdx: number;
  handFilter: 'L' | 'R' | null;
  ghostOn: boolean;
  metronomeOn: boolean;
  /** ループ練習（子ども発のトグル。listen では非表示）。 */
  loopOn?: boolean;
}

/** Section shape used by the section list. Mirrors @piano/core's
 *  `SectionDef` plus runtime fields like `_loadError`. */
export interface SongPanelSection {
  id: string;
  nameKey: string;
  descKey?: string;
  isBoss?: boolean;
}

/** Currently-selected song shape. The renderer reads boot-state flags
 *  (`_loaded`, `_loadError`) so a still-loading or failed score reads
 *  as the appropriate placeholder row. */
export interface SongPanelSong {
  titleKey: string;
  composerKey: string;
  sections: SongPanelSection[];
  _loaded?: boolean;
  _loadError?: string | null;
  bpm?: number;
  _bpmRescaled?: boolean;
}

/** DOM elements the renderer touches. */
export interface SongPanelRenderDom {
  songTitle: HTMLElement;
  songComposer: HTMLElement;
  streakCount: HTMLElement;
  streakCal: HTMLElement;
  songBpmHint: HTMLElement | null;
  tempoRow: HTMLElement;
  sectionList: HTMLElement;
  ghostToggle: HTMLElement;
  metronomeToggle: HTMLElement;
  ghostRow: HTMLElement | null;
  metronomeRow: HTMLElement | null;
  loopRow: HTMLElement | null;
  loopToggle: HTMLElement | null;
  fullSongRow: HTMLElement | null;
  fullSongToggle: HTMLElement | null;
  /** One-line, mode-conditional explainer under the mode row. Optional so
   *  partial-DOM tests / older shells degrade gracefully. */
  modeHint?: HTMLElement | null;
  /** Feed-forward nudge shown above the start button for a recently-struggled
   *  section. `Hint` is the container, `Text` the copy, `Apply` the one-tap
   *  "set it up for me" button. All optional so partial-DOM tests / older
   *  shells degrade gracefully. */
  songPreflightHint?: HTMLElement | null;
  /** One-line "here is where I'd start" under the section list. Required-
   *  nullable, not optional — a shipped control marked `?:` is one the compiler
   *  stops asking about at the call site (CLAUDE.md "silently dead controls"). */
  songTargetHint: HTMLElement | null;
  songPreflightText?: HTMLElement | null;
  songPreflightApply?: HTMLElement | null;
  songStart: HTMLElement;
}

export interface SongPanelRenderDeps {
  dom: SongPanelRenderDom;
  practice: SongPanelPracticeRef;
  /** Live current-song accessor (returns null between selections). */
  getCurrentSong(): SongPanelSong | null;
  /** Per-song progress accessor — fresh slice for each render so the
   *  unlock/star state is always current. */
  songProg(): SongPanelProgress;
  /** i18n translator. */
  t(key: string, vars?: Record<string, string | number>): string;
  /** YYYY-MM-DD formatter for the streak calendar. */
  dateKey(d: Date): string;
  /** Reactive lang getter (currently unused by the renderer itself but
   *  kept for parity with sibling modules — the i18n re-render is
   *  triggered externally via the langchange event). */
  getLang?(): Lang;
}

export interface SongPanelRender {
  /** Idempotent — call any time the practice state or current song
   *  changes. The shell passes `_renderer.render` into other modules
   *  via the same `renderSongPanel` short name. */
  render(): void;
}

const TEMPO_STEPS = [50, 60, 75, 90, 100] as const;

/** Give a section row the behaviour of a button: click, Enter or Space, and a
 *  name and state for screen readers. Selecting re-renders the list, so after a
 *  key press the focus is put back on the row that took the old one's place. */
function makeRowSelectable(row: HTMLElement, selected: boolean, select: () => void): void {
  row.style.cursor = 'pointer';
  row.tabIndex = 0;
  row.setAttribute('role', 'button');
  row.setAttribute('aria-pressed', String(selected));
  row.onclick = select;
  row.onkeydown = (e) => {
    if (e.key !== 'Enter' && e.key !== ' ') return;
    e.preventDefault(); // Space would scroll the panel
    const list = row.parentElement;
    const at = list ? Array.prototype.indexOf.call(list.children, row) : -1;
    select();
    (list?.children[at] as HTMLElement | undefined)?.focus();
  };
}

/** Build the renderer closure. Returns `{ render }` — the shell stores
 *  it under the legacy `renderSongPanel` short name and hands the same
 *  callback into practice-flow + song-panel-controls + user-songs-ui
 *  via their respective deps bags. */
export function createSongPanelRender(deps: SongPanelRenderDeps): SongPanelRender {
  function render(): void {
    const top = deps.practice.progress;
    if (!top) return;
    const sp = deps.songProg();
    const currentSong = deps.getCurrentSong();
    // Refresh title/composer on every render — selectSong sets them
    // once but a langchange while the panel is visible would otherwise
    // leave stale text in the previous language until reselect.
    if (currentSong) {
      deps.dom.songTitle.textContent = deps.t(currentSong.titleKey);
      deps.dom.songComposer.textContent = deps.t(currentSong.composerKey);
    }
    // 非減少のベストストリークを表示（減少する streakCount は出さない — banned-list）。
    deps.dom.streakCount.textContent = String(top.bestStreak || 0);
    deps.dom.streakCal.innerHTML = '';
    const days: string[] = [];
    for (let i = 6; i >= 0; i--) {
      const d = new Date();
      d.setDate(d.getDate() - i);
      days.push(deps.dateKey(d));
    }
    for (const k of days) {
      const cell = document.createElement('div');
      cell.className = 'streak-day' + (top.streakDays.includes(k) ? ' done' : '');
      cell.title = k;
      deps.dom.streakCal.appendChild(cell);
    }

    const tempoLocked = isFixedTempoMode(deps.practice.mode, deps.practice.fullSongMode);
    const displayedTempoPct = tempoLocked ? 100 : deps.practice.tempoPct;

    // Show the score's source BPM so the user knows why two versions
    // of the same piece can feel different at the same tempo% (e.g.
    // one Für Elise encoded at ♩=72, another at ♩=120).
    if (deps.dom.songBpmHint) {
      if (currentSong?._loaded && currentSong.bpm) {
        const bpm = Math.round(currentSong.bpm);
        const effective = Math.round((bpm * (displayedTempoPct || 100)) / 100);
        deps.dom.songBpmHint.textContent = '♩ = ' + bpm + ' → ' + effective;
        deps.dom.songBpmHint.classList.toggle('rescaled', !!currentSong._bpmRescaled);
      } else {
        deps.dom.songBpmHint.textContent = '';
      }
    }

    deps.dom.tempoRow.innerHTML = '';
    // The ladder belongs to the SECTION being practised, not the song. Climbing
    // it on the easy opening used to hand full speed to every other passage,
    // which is the one place the scaffold was actually needed.
    const selectedSecId = currentSong?.sections[deps.practice.sectionIdx]?.id;
    const sectionLadder = sectionTempoUnlocks(
      selectedSecId ? sp.sections[selectedSecId] : undefined
    );
    for (const step of TEMPO_STEPS) {
      const btn = document.createElement('button');
      const isActive = tempoLocked ? step === 100 : step === deps.practice.tempoPct;
      const isLocked = tempoLocked ? step !== 100 : sectionLadder[String(step)] !== true;
      btn.className = 'tempo-btn' + (isActive ? ' active' : '') + (isLocked ? ' locked' : '');
      // Lock indicator lives in CSS (.tempo-btn.locked::after) so the
      // disabled state reads as designed UI, not an emoji-pasted suffix.
      btn.textContent = step + '%';
      btn.disabled = isLocked;
      if (isLocked) btn.setAttribute('aria-label', deps.t('tempoLockedFmt', { n: step }));
      btn.onclick = () => {
        if (isLocked) return;
        deps.practice.tempoPct = step;
        render();
      };
      deps.dom.tempoRow.appendChild(btn);
    }
    deps.dom.tempoRow.style.opacity = tempoLocked ? '0.55' : '';
    // The stylesheet hides the whole tempo block on this class (a row of
    // padlocks that cannot be pressed asks a question with no answer); the
    // opacity is what a browser without :has() falls back to.
    deps.dom.tempoRow.classList.toggle('fixed', tempoLocked);

    deps.dom.sectionList.innerHTML = '';
    if (!currentSong || !currentSong._loaded || currentSong.sections.length === 0) {
      const row = document.createElement('div');
      row.className = 'section-row';
      if (currentSong?._loadError) {
        row.style.opacity = '0.85';
        // Escape user-supplied error string before innerHTML — a future
        // user-import could carry HTML-bearing text.
        const safe = String(currentSong._loadError).replace(/[<>&]/g, (c) =>
          c === '<' ? '&lt;' : c === '>' ? '&gt;' : '&amp;'
        );
        row.innerHTML =
          '<div class="section-icon">' +
          iconHtml('warning') +
          '</div>' +
          '<div style="font-size:.78rem;color:rgba(255,180,180,.95);line-height:1.35;">' +
          safe +
          '</div>' +
          '<div></div>';
      } else if (currentSong?._loaded) {
        // H2: genuinely LOADED but 0 sections (empty score / extraction found
        // nothing). Previously this shared the ⏳ "loading" row → the panel
        // read as "still loading" forever. Show a distinct, kid-friendly
        // "no parts to play" message instead.
        row.style.opacity = '0.85';
        row.innerHTML =
          '<div class="section-icon">' +
          iconHtml('song') +
          '</div>' +
          '<div style="font-size:.78rem;color:rgba(255,220,180,.95);line-height:1.35;">' +
          deps.t('songNoSections') +
          '</div><div></div>';
      } else {
        row.style.opacity = '0.6';
        row.innerHTML =
          '<div class="section-icon">' +
          iconHtml('loading') +
          '</div><div>' +
          deps.t('loadingScore') +
          '</div><div></div>';
      }
      deps.dom.sectionList.appendChild(row);
      return;
    }
    // Full-song challenge state — computed before the rows so a stale
    // fullSongMode (listen leftovers, or a save whose stars were reset)
    // can't leave the panel targeting a locked challenge.
    const isListenMode = deps.practice.mode === 'listen';
    const challenge = computeFullSongChallenge(
      currentSong.sections.map((s) => s.id),
      sp.sections as Record<string, { stars?: number } | undefined>
    );
    if (!isListenMode && deps.practice.fullSongMode && !challenge.unlocked) {
      deps.practice.fullSongMode = false;
    }
    const fullSongSelected = !isListenMode && deps.practice.fullSongMode;

    // Every section is playable from the first visit. The sequential lock (★1 on
    // A1 opened B, and so on) spent the player's freshest attention on the
    // easiest passage and kept them out of the one that needed work — the
    // opposite of how a piece is taught. In its place, ONE row carries a chip
    // saying where the app would start; the choice stays the player's.
    const attemptsPerSection: Record<string, number> = {};
    for (const sec of currentSong.sections) {
      const h = sp.history?.[sec.id];
      attemptsPerSection[sec.id] = Array.isArray(h) ? h.length : 0;
    }
    const target = pickPracticeTarget({
      sectionIds: currentSong.sections.map((x) => x.id),
      sections: sp.sections as Record<string, { stars: number; bestPct: number } | undefined>,
      attempts: attemptsPerSection,
    });

    currentSong.sections.forEach((sec, i) => {
      const row = document.createElement('div');
      const isTarget = target?.sectionId === sec.id;
      row.className =
        'section-row' + (sec.isBoss ? ' boss' : '') + (isTarget ? ' recommended' : '');
      const stars = sp.sections[sec.id]?.stars || 0;
      const chip = isTarget
        ? '<div class="section-chip">' +
          deps.t(target.reason === 'unplayed' ? 'targetChipUnplayed' : 'targetChipWeakest') +
          '</div>'
        : '';
      // Section name + desc come from i18n keys we control, so innerHTML
      // is acceptable here. Escape sec.descKey defensively in case a
      // future user-song path lets the user supply a key.
      row.innerHTML =
        '<div class="section-icon">' +
        (sec.isBoss ? '👑' : iconHtml('song')) +
        '</div>' +
        '<div>' +
        '<div style="font-weight:500;">' +
        deps.t(sec.nameKey) +
        chip +
        '</div>' +
        '<div style="font-size:.75rem; color:rgba(255,255,255,.45);">' +
        deps.t(sec.descKey ?? '') +
        '</div>' +
        '</div>' +
        '<div class="section-stars">' +
        '★'.repeat(stars) +
        '☆'.repeat(3 - stars) +
        '</div>';
      makeRowSelectable(row, i === deps.practice.sectionIdx && !fullSongSelected, () => {
        deps.practice.sectionIdx = i;
        // Picking a section deselects the full-song challenge target.
        deps.practice.fullSongMode = false;
        render();
      });
      deps.dom.sectionList.appendChild(row);
      if (i === deps.practice.sectionIdx && !fullSongSelected) {
        row.style.outline = '2px solid rgba(255,200,230,.6)';
      }
    });

    // 👑 1曲チャレンジ row — the visible endpoint of the practice path
    // ("eventually you play the whole song"). Guided/rhythm only: in listen
    // mode the existing "Play full song" toggle already covers listening
    // through. Locked (with a deterministic, chaseable goal) until every
    // section has ★1; once unlocked it behaves like a boss section, and the
    // scored rhythm run persists under FULL_SONG_SECTION_ID.
    if (!isListenMode) {
      const row = document.createElement('div');
      const challengeIsTarget = target?.reason === 'fullSong' && challenge.unlocked;
      row.className =
        'section-row challenge' +
        (challenge.unlocked ? '' : ' locked') +
        (challengeIsTarget ? ' recommended' : '');
      const desc = challenge.unlocked
        ? deps.t('fullSongChallengeReady')
        : deps.t('fullSongChallengeLockedFmt', {
            n: challenge.totalSections - challenge.clearedSections,
          });
      row.innerHTML =
        '<div class="section-icon">' +
        (challenge.unlocked ? '👑' : iconHtml('locked')) +
        '</div>' +
        '<div>' +
        '<div style="font-weight:600;">' +
        deps.t('fullSongChallengeName') +
        (challengeIsTarget
          ? '<div class="section-chip">' + deps.t('targetChipFullSong') + '</div>'
          : '') +
        '</div>' +
        '<div style="font-size:.75rem; color:rgba(255,255,255,.45);">' +
        desc +
        '</div>' +
        '</div>' +
        '<div class="section-stars">' +
        '★'.repeat(challenge.stars) +
        '☆'.repeat(3 - challenge.stars) +
        '</div>';
      if (challenge.unlocked) {
        makeRowSelectable(row, fullSongSelected, () => {
          deps.practice.fullSongMode = true;
          render();
        });
        if (fullSongSelected) {
          row.style.outline = '2px solid rgba(255,215,0,.65)';
        }
      }
      deps.dom.sectionList.appendChild(row);
    }

    // Mode + hand picker active-state highlight (the controls module
    // owns the click-handler wiring; the renderer just paints state).
    document.querySelectorAll('#modeRow .hand-btn').forEach((b) => {
      b.classList.toggle('active', b.getAttribute('data-mode') === deps.practice.mode);
    });
    document.querySelectorAll('#handRow .hand-btn').forEach((b) => {
      const h = b.getAttribute('data-hand');
      const active =
        h === 'L' || h === 'R' ? deps.practice.handFilter === h : !deps.practice.handFilter;
      b.classList.toggle('active', active);
    });
    // Mode explainer — teaches Listen/Guided/Rhythm in place as the kid taps.
    if (deps.dom.modeHint) {
      const hintKey =
        deps.practice.mode === 'listen'
          ? 'modeListenDesc'
          : deps.practice.mode === 'rhythm'
            ? 'modeRhythmDesc'
            : 'modeGuidedDesc';
      deps.dom.modeHint.textContent = deps.t(hintKey);
    }

    deps.dom.ghostToggle.classList.toggle('on', deps.practice.ghostOn);
    deps.dom.metronomeToggle.classList.toggle('on', deps.practice.metronomeOn);
    const showRhythmOpts = deps.practice.mode === 'rhythm';
    const showListenOpts = deps.practice.mode === 'listen';
    if (deps.dom.ghostRow) deps.dom.ghostRow.style.display = showRhythmOpts ? '' : 'none';
    if (deps.dom.metronomeRow) {
      deps.dom.metronomeRow.style.display = showRhythmOpts ? '' : 'none';
    }
    // ループ練習 — guided/rhythm で表示（listen は一回性の視聴なので非表示）。
    // 1曲チャレンジ選択中も非表示 — 通しは必ず結果カード（クリア判定）で終わる。
    if (deps.dom.loopRow) {
      deps.dom.loopRow.style.display = showListenOpts || fullSongSelected ? 'none' : '';
    }
    if (deps.dom.loopToggle) {
      deps.dom.loopToggle.classList.toggle('on', !!deps.practice.loopOn);
    }
    if (deps.dom.fullSongRow) {
      deps.dom.fullSongRow.style.display = showListenOpts ? '' : 'none';
    }
    if (deps.dom.fullSongToggle) {
      deps.dom.fullSongToggle.classList.toggle('on', deps.practice.fullSongMode);
    }
    // Full-song mode ignores the section picker — visually dim it so
    // the kid understands the choice doesn't matter.
    const sectionListDimmed = showListenOpts && deps.practice.fullSongMode;
    deps.dom.sectionList.style.opacity = sectionListDimmed ? '0.4' : '';
    deps.dom.sectionList.style.pointerEvents = sectionListDimmed ? 'none' : '';

    // Start button copy: Listen mode reads as "Start listening"; the scored
    // full-song run reads as the challenge CTA ("🏆 チャレンジスタート！").
    deps.dom.songStart.textContent = deps.t(
      deps.practice.mode === 'listen'
        ? 'startListening'
        : fullSongSelected && deps.practice.mode === 'rhythm'
          ? 'startChallenge'
          : 'startPractice'
    );

    // The standing recommendation, spelled out once under the list. The chip on
    // the row says WHICH; this says why, which is the half that teaches — the
    // same reason `#modeHint` explains the modes where the choice is made.
    // Listen mode is exempt: there is nothing to work on, you are listening.
    if (deps.dom.songTargetHint) {
      const el = deps.dom.songTargetHint;
      const showTarget = target != null && deps.practice.mode !== 'listen';
      el.style.display = showTarget ? '' : 'none';
      el.textContent = showTarget
        ? deps.t(
            target.reason === 'unplayed'
              ? 'targetHintUnplayed'
              : target.reason === 'fullSong'
                ? 'targetHintFullSong'
                : 'targetHintWeakest'
          )
        : '';
    }

    // Feed-forward scaffold: if the selected section ended its recent runs in
    // misses, nudge toward a strategy BEFORE the next attempt — but only when
    // the kid is about to play (already in Listen → no nudge needed). The
    // suggestion escalates with struggle depth (just-listen → one-hand /
    // slower-tempo, matched to the latest attempt's bottleneck), and a one-tap
    // button applies it (kid keeps control — the hand/mode/tempo rows still win).
    if (deps.dom.songPreflightHint) {
      const sel = currentSong?.sections[deps.practice.sectionIdx];
      const hist = sel
        ? (sp.history?.[sel.id] as Array<{ a?: number; s?: number }> | undefined)
        : undefined;
      const entries = Array.isArray(hist) ? hist.map((h) => ({ a: h?.a ?? 0, s: h?.s ?? 0 })) : [];
      const plan = planSectionScaffold(entries);
      // 1曲チャレンジ選択中はセクション単位のナッジを出さない（対象が違う）。
      const show = deps.practice.mode !== 'listen' && !fullSongSelected && plan.show;
      deps.dom.songPreflightHint.style.display = show ? '' : 'none';

      // Resolve the effective strategy: slow-tempo can't apply when already at
      // the slowest tempo, so it falls back to one-hand.
      let strategy = plan.strategy;
      if (strategy === 'slowTempo' && deps.practice.tempoPct <= TEMPO_STEPS[0]) {
        strategy = 'oneHand';
      }
      const textKey =
        strategy === 'oneHand'
          ? 'preflightHintOneHand'
          : strategy === 'slowTempo'
            ? 'preflightHintSlow'
            : 'preflightHint';
      if (deps.dom.songPreflightText) {
        deps.dom.songPreflightText.textContent = show ? deps.t(textKey) : '';
      }

      // One-tap apply: set the suggested control and re-render so the hand /
      // mode / tempo rows reflect it. All three mutations are side-effect-free
      // (identical to what the manual buttons do).
      const applyBtn = deps.dom.songPreflightApply;
      if (applyBtn) {
        applyBtn.style.display = show ? '' : 'none';
        if (show) {
          if (strategy === 'oneHand') {
            applyBtn.textContent = deps.t('preflightApplyOneHand');
            applyBtn.onclick = () => {
              deps.practice.handFilter = 'R';
              render();
            };
          } else if (strategy === 'slowTempo') {
            const slowest =
              TEMPO_STEPS.find((t) => sectionLadder[String(t)] === true) ?? deps.practice.tempoPct;
            applyBtn.textContent = deps.t('preflightApplySlowFmt', { v: slowest });
            applyBtn.onclick = () => {
              deps.practice.tempoPct = slowest;
              render();
            };
          } else {
            applyBtn.textContent = deps.t('preflightApplyListen');
            applyBtn.onclick = () => {
              deps.practice.mode = 'listen';
              render();
            };
          }
        } else {
          applyBtn.onclick = null;
        }
      }
    }
  }

  return { render };
}
