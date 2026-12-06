// MIDI render — keyboard / beams / chord-display + the keyboard
// hint-notes builder. Phase 0d batch 16 extraction from legacy-app.js.
//
// Three small thin-wrapper helpers + one cohesive computation:
//
//   • drawMidiKeyboard — virtual 88-key bottom strip; delegates to
//     PianoCore.drawMidiKeyboard with the live midiState + the
//     practice hint-notes set.
//
//   • drawMidiBeams — sustained-note vertical beams from the keyboard
//     up to the previous note row; PianoCore.drawMidiBeams.
//
//   • drawMidiChordDisplay — chord-name overlay with two layouts:
//     free-play big centered + scale-pulse, practice quiet small
//     above the keyboard. 1800ms fade-in / fade-out lifecycle.
//
//   • buildKeyboardHintNotes — pure function. Walks the upcoming
//     section notes from the current cursor and returns a Map of
//     midi → { hand, primary } for the keyboard renderer's
//     "next-up" highlight. Chord-mates within ±CHORD_MATE_TOLERANCE_MS
//     of the primary note share the highlight at lower intensity.
//     Returns null when there's nothing to highlight (skips the
//     map allocation entirely on idle frames).

/** MIDI runtime slice — shared with practice-tick + render-late.
 *  Matches the canonical `MidiState` shape from `@piano/core/state/midi-state`. */
export interface MidiRenderMidiState {
  activeNotes: Map<number, { velocity: number; onTimeMs: number; synColor: string | null }>;
  sustainOn: boolean;
  sustainedNotes: Set<number>;
  lastChordName: string;
  lastChordTimeMs: number;
}

/** Practice slice — only the section + cursor + mode are read. */
export interface MidiRenderPracticeRef {
  enabled: boolean;
  mode: string;
  sectionNotes: Array<{
    timeMs: number;
    midi: number;
    hand?: string;
    hit?: boolean;
    missed?: boolean;
    _filtered?: boolean;
  }>;
  currentNoteIdx: number;
}

/** Hint entry returned by buildKeyboardHintNotes. */
export interface KeyboardHint {
  hand?: string;
  primary: boolean;
}

/** Build the next-up keyboard hint set. Pure: no DOM/canvas writes,
 *  no clock reads. Tested in isolation.
 *
 *  - returns null when there's nothing to highlight (practice off,
 *    listen mode, or no remaining unresolved notes)
 *  - the "primary" hint is the very next unresolved note (gets the
 *    down-arrow in the renderer)
 *  - chord-mates within ±chordMateToleranceMs share the highlight
 *    at lower intensity (primary: false) so they stay visually
 *    subordinate */
export function buildKeyboardHintNotes(
  practice: MidiRenderPracticeRef,
  chordMateToleranceMs: number
): Map<number, KeyboardHint> | null {
  if (!practice.enabled || practice.mode === 'listen') return null;
  const notes = practice.sectionNotes;
  // Defensive: a partially-wired shell proxy that omits sectionNotes
  // (or hands in an undefined value) would otherwise throw
  // `Cannot read properties of undefined (reading 'length')` on every
  // frame. The crash was observed in server.log 2026-05-12 22:48
  // during fullSong listen mode — the shell-midi-handlers proxy
  // forwarded only `enabled`, so `practice.mode` returned undefined,
  // the 'listen' short-circuit above missed, and the code below blew
  // up on `notes.length`. The proxy is fixed but this guard keeps the
  // contract robust against future wireup regressions.
  if (!notes || typeof (notes as { length?: number }).length !== 'number') return null;
  let idx = practice.currentNoteIdx | 0;
  while (idx < notes.length && (notes[idx].hit || notes[idx].missed)) idx++;
  if (idx >= notes.length) return null;
  const cur = notes[idx];
  const out = new Map<number, KeyboardHint>();
  out.set(cur.midi, { hand: cur.hand, primary: true });
  for (let i = idx + 1; i < notes.length; i++) {
    const m = notes[i];
    if (m.timeMs - cur.timeMs > chordMateToleranceMs) break;
    if (m.hit || m.missed || m._filtered) continue;
    if (!out.has(m.midi)) out.set(m.midi, { hand: m.hand, primary: false });
  }
  return out;
}

/** Guided 用: いま押すべき和音クラスタ全体の midi 集合（正解済み含む）。
 *  鍵盤レンダラが「点灯中だが期待外 = このキーがちがう」を淡色化する
 *  ために使う。正解して押し続けている鍵が誤って淡色化されないよう、
 *  解決済みのクラスタメンバー（カーソルの後ろ）も含める。
 *  練習外 / listen / 残ノーツ無しは null。 */
export function buildExpectedClusterSet(
  practice: MidiRenderPracticeRef,
  chordMateToleranceMs: number
): Set<number> | null {
  if (!practice.enabled || practice.mode === 'listen') return null;
  const notes = practice.sectionNotes;
  if (!notes || typeof (notes as { length?: number }).length !== 'number') return null;
  let idx = practice.currentNoteIdx | 0;
  while (idx < notes.length && (notes[idx].hit || notes[idx].missed)) idx++;
  if (idx >= notes.length) return null;
  const cur = notes[idx];
  const out = new Set<number>([cur.midi]);
  for (let i = idx + 1; i < notes.length; i++) {
    const m = notes[i];
    if (m.timeMs - cur.timeMs > chordMateToleranceMs) break;
    out.add(m.midi);
  }
  for (let i = idx - 1; i >= 0; i--) {
    const m = notes[i];
    if (cur.timeMs - m.timeMs > chordMateToleranceMs) break;
    out.add(m.midi);
  }
  return out;
}

/** PianoCore.drawMidiKeyboard forwarder type. */
export type DrawMidiKeyboardFn = (ctx: CanvasRenderingContext2D, midiState: any, opts: any) => void;

/** PianoCore.drawMidiBeams forwarder type. */
export type DrawMidiBeamsFn = (ctx: CanvasRenderingContext2D, midiState: any, opts: any) => void;

/** Live screen + keyboard layout. */
export interface MidiRenderLayout {
  W: number;
  H: number;
  kbHeight: number;
  kbSafeBottom: number;
}

export interface MidiRenderDeps {
  ctx: CanvasRenderingContext2D;
  midiState: MidiRenderMidiState;
  practice: MidiRenderPracticeRef;
  /** Live layout snapshot — re-read each frame in case of resize. */
  getLayout(): MidiRenderLayout;
  /** PianoCore wrappers. */
  drawMidiKeyboard: DrawMidiKeyboardFn;
  drawMidiBeams: DrawMidiBeamsFn;
  /** Pitch → screen-X mapping for the beam columns. */
  midiToScreenX: (midi: number) => number;
  /** Theme-aware color for a given MIDI pitch. */
  noteThemeColor: (midi: number) => string;
  /** Practice chord-mate tolerance (ms) — notes within this window of
   *  the primary cue are considered chord-mates and share the hint at
   *  lower intensity. Mirrors CONFIG.CHORD_MATE_TOLERANCE_MS. */
  chordMateToleranceMs: number;
  /** Whether the perf profile allows shadowBlur on text. iOS Safari
   *  on low-tier devices forces software raster on shadowBlur — gate
   *  via PERF_PROFILE so the chord display stays smooth on weak HW. */
  shadowBlurEnabled: boolean;
  /** i18n labels — refresh via setLabels. The keyboard renders the
   *  sustain-pedal label when sustainOn=true. */
  sustainLabel: string;
}

export interface MidiRender {
  drawKeyboard(): void;
  drawBeams(timeMs: number): void;
  drawChordDisplay(timeMs: number): void;
  setLabels(labels: { sustainLabel: string }): void;
}

const CHORD_LIFE_MS = 1800;
const CHORD_FADE_IN = 0.12;

export function createMidiRender(deps: MidiRenderDeps): MidiRender {
  let sustainLabel = deps.sustainLabel;

  function drawKeyboard(): void {
    const layout = deps.getLayout();
    deps.drawMidiKeyboard(deps.ctx, deps.midiState, {
      screenW: layout.W,
      screenH: layout.H,
      kbHeight: layout.kbHeight,
      kbSafeBottom: layout.kbSafeBottom,
      noteThemeColor: deps.noteThemeColor,
      sustainLabel,
      hintNotes: buildKeyboardHintNotes(deps.practice, deps.chordMateToleranceMs),
      // ちがう指の淡色化は guided のみ — rhythm は音楽が進むので「期待」
      // の境界が刻々と動き、正しく弾いた直後のキーを誤淡色化しやすい。
      expectedNotes:
        deps.practice.mode === 'guided'
          ? buildExpectedClusterSet(deps.practice, deps.chordMateToleranceMs)
          : null,
      nowMs: performance.now(),
    });
  }

  function drawBeams(timeMs: number): void {
    const layout = deps.getLayout();
    deps.drawMidiBeams(deps.ctx, deps.midiState, {
      kbTop: layout.H - layout.kbHeight - layout.kbSafeBottom,
      timeMs,
      midiToScreenX: deps.midiToScreenX,
      noteThemeColor: deps.noteThemeColor,
    });
  }

  // One sprite: the chord name on screen. Replaced when the name, the size or
  // the glow changes — a few times a second at most, not sixty.
  let chordSprite: { key: string; canvas: HTMLCanvasElement; w: number; h: number } | null = null;
  let chordSpriteUnavailable = false;
  /** Backing-store scale of the sprite, so it stays sharp on a 2x display and
   *  at the top of the pulse (1.08x). */
  const CHORD_SPRITE_SCALE = 2;

  function getChordSprite(
    name: string,
    fontPx: number,
    glow: boolean
  ): { canvas: HTMLCanvasElement; w: number; h: number } | null {
    if (chordSpriteUnavailable) return null;
    const key = name + '|' + fontPx + '|' + (glow ? 1 : 0);
    if (chordSprite && chordSprite.key === key) return chordSprite;
    try {
      const canvas = chordSprite?.canvas ?? document.createElement('canvas');
      const font = 'bold ' + fontPx + 'px -apple-system, sans-serif';
      const probe = canvas.getContext('2d');
      if (!probe) throw new Error('no 2d context');
      probe.font = font;
      const pad = glow ? 48 : 8;
      const w = Math.ceil(probe.measureText(name).width) + pad * 2;
      const h = Math.ceil(fontPx * 1.3) + pad * 2;
      canvas.width = w * CHORD_SPRITE_SCALE; // resizing also clears it
      canvas.height = h * CHORD_SPRITE_SCALE;
      const c = canvas.getContext('2d');
      if (!c || w <= pad * 2) throw new Error('no 2d context');
      c.scale(CHORD_SPRITE_SCALE, CHORD_SPRITE_SCALE);
      c.font = font;
      c.fillStyle = 'rgb(255, 230, 150)';
      c.textAlign = 'center';
      c.textBaseline = 'middle';
      if (glow) {
        c.shadowColor = 'rgba(255, 200, 80, 0.8)';
        c.shadowBlur = 24 * CHORD_SPRITE_SCALE;
      }
      c.fillText(name, w / 2, h / 2);
      chordSprite = { key, canvas, w, h };
      return chordSprite;
    } catch {
      // No canvas here (tests, an exotic host): draw the text directly.
      chordSpriteUnavailable = true;
      return null;
    }
  }

  function drawChordDisplay(timeMs: number): void {
    const ms = deps.midiState;
    if (!ms.lastChordName) return;
    const age = timeMs - ms.lastChordTimeMs;
    if (age > CHORD_LIFE_MS) return;
    const t = age / CHORD_LIFE_MS;
    const alpha =
      t < CHORD_FADE_IN
        ? t / CHORD_FADE_IN
        : Math.max(0, 1 - (t - CHORD_FADE_IN) / (1 - CHORD_FADE_IN));
    const layout = deps.getLayout();
    const ctx = deps.ctx;
    ctx.save();
    const useShadow = deps.shadowBlurEnabled;
    if (deps.practice.enabled) {
      // Quiet practice variant: above the keyboard, small, fade-only.
      const yPos = layout.H - layout.kbHeight - layout.kbSafeBottom - 22;
      ctx.translate(layout.W / 2, yPos);
      ctx.fillStyle = 'rgba(255, 220, 140, ' + (alpha * 0.75).toFixed(3) + ')';
      ctx.font =
        '500 ' + Math.round(Math.min(28, layout.W * 0.022)) + 'px -apple-system, sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      if (useShadow) {
        ctx.shadowColor = 'rgba(255, 200, 80, 0.5)';
        ctx.shadowBlur = 10;
      }
      ctx.fillText(ms.lastChordName, 0, 0);
      ctx.restore();
      return;
    }
    // Free-play celebration variant: big centered + scale-pulse.
    const scale = 0.9 + 0.18 * Math.sin(Math.min(t, 1) * Math.PI);
    const fontPx = Math.round(Math.min(72, layout.W * 0.06));
    // The name is drawn ONCE into a sprite and stamped at the pulsing scale.
    // As text it had a different scale on every frame, so the browser shaped
    // and rasterized 72 px glyphs again each time: 13 % of the frame under
    // dense playing with no GPU (measured 2026-12-06).
    const sprite = getChordSprite(ms.lastChordName, fontPx, useShadow);
    if (sprite) {
      const w = sprite.w * scale;
      const h = sprite.h * scale;
      ctx.globalAlpha = alpha;
      ctx.drawImage(sprite.canvas, layout.W / 2 - w / 2, layout.H * 0.42 - h / 2, w, h);
      ctx.restore();
      return;
    }
    ctx.translate(layout.W / 2, layout.H * 0.42);
    ctx.scale(scale, scale);
    ctx.fillStyle = 'rgba(255, 230, 150, ' + alpha + ')';
    ctx.font = 'bold ' + fontPx + 'px -apple-system, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    if (useShadow) {
      ctx.shadowColor = 'rgba(255, 200, 80, 0.8)';
      ctx.shadowBlur = 24;
    }
    ctx.fillText(ms.lastChordName, 0, 0);
    ctx.restore();
  }

  function setLabels(labels: { sustainLabel: string }): void {
    sustainLabel = labels.sustainLabel;
  }

  return { drawKeyboard, drawBeams, drawChordDisplay, setLabels };
}
