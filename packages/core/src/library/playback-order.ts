// MusicXML playback-order parser + note re-timer.
//
// OSMD's public API doesn't surface <repeat> / <ending> / D.C. / D.S. /
// Coda / Fine markers (still true in 1.9.9), so we read them ourselves
// and walk the score's measure list to produce the linear playback
// order — the sequence of measure indices in the order they should
// sound.
//
// Then `expandNotesByPlaybackOrder` re-times a per-measure note list
// to follow that order, producing a flat monotonic timeline ready for
// the audio scheduler / lane renderer / cursor sync.
//
// Pure module — same DOMParser-injectable pattern as
// musicxml-meta.ts / score-timing.ts. Caller (legacy shell) handles
// the fetch + xml-text caching; this module just parses + re-times.

/** A minimal DOMParser-like — typed structurally so node-side
 *  callers can inject linkedom without TS complaining. */
type DOMParserLike = { parseFromString(text: string, type: string): Document };

export interface PlaybackOrderOptions {
  /** Inject a DOMParser implementation (e.g. linkedom in node tests).
   *  Defaults to `globalThis.DOMParser`. */
  parser?: DOMParserLike;
  /** 走査対象パートの index（part-list 順、既定 0）。範囲外は 0 に
   *  フォールバック。リピート / volta / D.C. 等の構造マーカーは譜面全体に
   *  掛かるが、どのパートに書かれるかは種別で違う（repeat は全パート、
   *  volta は最上段だけ、が慣例）。そのため選択パートが或る種別を 1 つも
   *  持たないときだけ、その種別を他パートから補完する（MARKER_KINDS）。 */
  partIndex?: number;
}

/** Per-measure structural marker bag — what the parser collected from
 *  the XML for one measure before walking the iterator. Exported so
 *  Phase 0c modules can build their own tests / fixtures around the
 *  shape without re-deriving it. */
export interface MeasureMarkers {
  startsEnding: Record<string, boolean>;
  stopsEnding: Record<string, boolean>;
  fwdRepeat: boolean;
  bwdRepeat: boolean;
  dacapo: boolean;
  fine: boolean;
  tocoda: boolean;
  coda: boolean;
  segno: boolean;
  dalsegno: boolean;
}

/** A note record consumed by `expandNotesByPlaybackOrder`. The legacy
 *  shell's note shape is wider (carries `tieStart` / `hit` / etc.); we
 *  only depend on the timing-relevant fields here so consumers with
 *  richer notes pass through cleanly via TypeScript's structural
 *  subtyping. */
export interface PlaybackOrderNote {
  midi: number;
  /** 'B' is a backing-part note (a voice line over the piano): it is expanded
   *  on the same playback order as the practice part, but never practised. */
  hand: 'L' | 'R' | 'B';
  /** Onset in seconds at the score's authored tempo, relative to score start. */
  timeSec: number;
  /** Duration in seconds at the authored tempo. */
  durSec: number;
  measureIdx: number;
  inBarQuarters: number;
}

/** Output note for the expanded timeline. Adds `cursorJump` flagging
 *  the first note after a non-sequential measure transition. */
export interface ExpandedNote extends PlaybackOrderNote {
  /** When this note is the first after a back-jump or forward-skip,
   *  carries the new measure index so the cursor walker knows to
   *  re-anchor. Null on sequential transitions. */
  cursorJump: number | null;
}

/** Source measure timing — both arrays parallel to the score's
 *  measure list. The audio scheduler computes these via
 *  `buildMeasureTimingFromXml`. */
export interface SourceMeasureTiming {
  startSec: ReadonlyArray<number>;
  durSec: ReadonlyArray<number>;
}

/** 構造マーカーの種別。クロスパート補完はこの単位で行う — パート単位で
 *  まとめて差し替えると、repeat は持つが `<ending>` を持たないパート
 *  （歌+ピアノ譜のピアノパートがまさにこれ）で volta が丸ごと落ちる。 */
type MarkerKind = 'ending' | 'repeat' | 'jump';

const MARKER_KINDS: ReadonlyArray<MarkerKind> = ['ending', 'repeat', 'jump'];

/**
 * Parse the playback order from raw MusicXML text. Returns a flat
 * array of measure indices — `[0, 1, 2, ...]` for a linear score, but
 * with back-jumps + 2nd-ending skips for `|: ... :|`, `1. / 2.` voltas,
 * D.C. al Fine, D.S. al Coda, etc.
 *
 * Returns an empty array when the XML has no `<part>` elements (caller
 * should fall back to a linear `0..N-1` order).
 *
 * Algorithm walks the measure list with a safety counter so a degenerate
 * jump configuration can't infinite-loop.
 */
export function parsePlaybackOrderFromXml(
  xmlText: string,
  opts: PlaybackOrderOptions = {}
): number[] {
  const ParserCtor = opts.parser ?? (typeof DOMParser !== 'undefined' ? new DOMParser() : null);
  if (!ParserCtor) throw new Error('DOMParser not available; pass opts.parser');
  const parser: DOMParserLike =
    'parseFromString' in ParserCtor
      ? (ParserCtor as DOMParserLike)
      : new (ParserCtor as { new (): DOMParserLike })();
  const dom = parser.parseFromString(xmlText, 'text/xml');
  const partEls = dom.querySelectorAll('part');
  if (!partEls.length) return [];
  // 範囲外の partIndex は 0（先頭パート）にフォールバック。
  const rawIdx = opts.partIndex ?? 0;
  const partIdx = rawIdx >= 0 && rawIdx < partEls.length ? rawIdx : 0;

  /** 1 パート分の <measure> 群から構造マーカーを収集する。 */
  const collectMarkers = (partEl: Element): MeasureMarkers[] => {
    const info: MeasureMarkers[] = [];
    partEl.querySelectorAll('measure').forEach((m) => {
      const startsEnding: Record<string, boolean> = {};
      const stopsEnding: Record<string, boolean> = {};
      for (const e of Array.from(m.querySelectorAll('ending'))) {
        const num = e.getAttribute('number');
        const type = e.getAttribute('type');
        if (num == null) continue;
        // `<ending number="1,2">` は正規の MusicXML（複数括弧の共有）。カンマ区切りを
        // 番号ごとに正規化し、番号単位で startsEnding / stopsEnding を立てる。
        // これを怠ると raw キー完全一致になり、2周目の括弧探索が失敗して曲が途中で切れる。
        const nums = num
          .split(',')
          .map((s) => s.trim())
          .filter((s) => s.length > 0);
        for (const n of nums) {
          if (type === 'start') startsEnding[n] = true;
          if (type === 'stop' || type === 'discontinue') stopsEnding[n] = true;
        }
      }
      let fwdRepeat = false;
      let bwdRepeat = false;
      for (const r of Array.from(m.querySelectorAll('barline repeat'))) {
        const dir = r.getAttribute('direction');
        if (dir === 'forward') fwdRepeat = true;
        if (dir === 'backward') bwdRepeat = true;
      }
      // D.C. / D.S. / Coda / Fine markers. MusicXML places these on
      // <direction><sound dacapo|dalsegno|tocoda|coda|segno|fine="..."/>;
      // some engravers omit the <sound> and use <words> only, so check
      // both. Jumps fire at most once each so safety can't loop.
      let dacapo = false;
      let fine = false;
      let tocoda = false;
      let coda = false;
      let segno = false;
      let dalsegno = false;
      // <direction><sound .../> と measure 直下 <sound .../> の両方を走査する。
      // 後者は <direction> を介さない書式で、score-timing.ts では既に対応済み
      // （この非対称を解消しないと同じ譜面でテンポは読めるのにジャンプだけ不発になる）。
      const soundEls = [
        ...Array.from(m.querySelectorAll('direction sound')),
        ...Array.from(m.children).filter((c) => c.tagName.toLowerCase() === 'sound'),
      ];
      for (const s of soundEls) {
        if (s.getAttribute('dacapo') === 'yes') dacapo = true;
        if (s.getAttribute('fine') === 'yes') fine = true;
        if (s.getAttribute('tocoda')) tocoda = true;
        if (s.getAttribute('coda')) coda = true;
        if (s.getAttribute('segno')) segno = true;
        if (s.getAttribute('dalsegno')) dalsegno = true;
      }
      // 着地点を <sound> 属性ではなく記号要素だけで書く譜面も普通に存在する
      // （<direction-type><coda/> / <segno/>）。この場合 segnoIdx / codaIdx が
      // 立たず D.S. / To Coda が不発になるため、記号要素も拾う。
      if (m.querySelector('direction direction-type coda')) coda = true;
      if (m.querySelector('direction direction-type segno')) segno = true;
      for (const w of Array.from(m.querySelectorAll('direction words'))) {
        const text = (w.textContent || '').trim();
        if (/^D\.?C\./i.test(text) || /Da\s*Capo/i.test(text)) dacapo = true;
        if (/^Fine\b/i.test(text)) fine = true;
        if (/^To\s*Coda/i.test(text)) tocoda = true;
        if (/^D\.?S\./i.test(text) || /Dal\s*Segno/i.test(text)) dalsegno = true;
      }
      info.push({
        startsEnding,
        stopsEnding,
        fwdRepeat,
        bwdRepeat,
        dacapo,
        fine,
        tocoda,
        coda,
        segno,
        dalsegno,
      });
    });
    return info;
  };

  /** 「このパートは種別 kind のマーカーを持つか」。補完はパート単位では
   *  なく種別単位でしか正しく効かない（下の MARKER_KINDS の説明を参照）。 */
  const hasKind = (list: MeasureMarkers[], kind: MarkerKind): boolean => {
    if (kind === 'ending') {
      return list.some(
        (m) => Object.keys(m.startsEnding).length > 0 || Object.keys(m.stopsEnding).length > 0
      );
    }
    if (kind === 'repeat') return list.some((m) => m.fwdRepeat || m.bwdRepeat);
    return list.some((m) => m.dacapo || m.fine || m.tocoda || m.coda || m.segno || m.dalsegno);
  };

  /** 種別 kind のフィールドだけを donor から dst へ小節単位でコピーする。 */
  const copyKind = (dst: MeasureMarkers[], src: MeasureMarkers[], kind: MarkerKind): void => {
    for (let k = 0; k < dst.length; k++) {
      const d = dst[k];
      const s = src[k];
      if (kind === 'ending') {
        d.startsEnding = s.startsEnding;
        d.stopsEnding = s.stopsEnding;
      } else if (kind === 'repeat') {
        d.fwdRepeat = s.fwdRepeat;
        d.bwdRepeat = s.bwdRepeat;
      } else {
        d.dacapo = s.dacapo;
        d.fine = s.fine;
        d.tocoda = s.tocoda;
        d.coda = s.coda;
        d.segno = s.segno;
        d.dalsegno = s.dalsegno;
      }
    }
  };

  const info = collectMarkers(partEls[partIdx]);
  // クロスパート補完は「種別ごと」に行う（2026-08-22）。
  //
  // 構造マーカーは譜面全体に掛かるが、どのパートに書かれるかは種別で
  // 違う: `<barline><repeat/>` は全パートに書くのが普通なのに対し、
  // volta 括弧 `<ending>` は最上段パートにだけ描くのが記譜の慣例。
  // 以前はパート単位の全置換で、「選択パートにマーカーが皆無」のときしか
  // フォールバックしなかったため、この組み合わせで穴が空いていた:
  // 歌+ピアノ譜のピアノパートは repeat を持つので「マーカーは有る」と
  // 判定され、`<ending>` が 1 つも無いまま演奏順が組まれる → リピートは
  // 取るのに 2 周目の 1 番括弧を飛ばさない。実データで確認したのは
  // Schubert の「ます」(25小節を再演)・「セレナーデ」(28-36小節を再演)。
  // OSMD は最上段の括弧を描くので、画面には 1./2. が見えているのに
  // アプリだけ無視する、という食い違いになっていた。
  //
  // ドナー探索は他パートを index 順（= 上段優先）に走査し、種別を持つ
  // 最初のパートを採る。小節数が一致しないパートは、コピーが小節単位で
  // ズレる（1番括弧を無関係な小節に立てる）ので採らない。
  const donors = new Map<number, MeasureMarkers[]>();
  for (const kind of MARKER_KINDS) {
    if (hasKind(info, kind)) continue;
    for (let p = 0; p < partEls.length; p++) {
      if (p === partIdx) continue;
      let donor = donors.get(p);
      if (!donor) {
        donor = collectMarkers(partEls[p]);
        donors.set(p, donor);
      }
      if (donor.length !== info.length || !hasKind(donor, kind)) continue;
      copyKind(info, donor, kind);
      break;
    }
  }

  // Pre-scan for segno / coda landing positions (used by D.S. and
  // To Coda jumps). First occurrence wins — multi-segno scores are
  // rare and we'd need name matching for those.
  let segnoIdx = -1;
  let codaIdx = -1;
  for (let k = 0; k < info.length; k++) {
    if (info[k].segno && segnoIdx < 0) segnoIdx = k;
    if (info[k].coda && codaIdx < 0) codaIdx = k;
  }

  const order: number[] = [];
  const repeatTaken = new Set<number>();
  let i = 0;
  let repeatStartIdx = 0;
  let dcFired = false;
  let dsFired = false;
  let safety = 0;
  while (i < info.length && safety < info.length * 8) {
    safety++;
    const m = info[i];
    // Skip 1st-ending volta on the second pass: jump forward to 2nd / 3rd
    // ending or out of the volta block. Only a PURE 1st ending is skipped —
    // a comma-shared ending (number="1,2") sounds on BOTH passes, so it must
    // never enter the skip search (which, when the ending carries a stop
    // marker, would drop its second pass).
    const only1stEnding = !Object.keys(m.startsEnding).some((n) => n !== '1');
    if (m.startsEnding['1'] && only1stEnding && repeatTaken.has(repeatStartIdx)) {
      // 再開点 = 「'1' 以外の番号で始まる括弧」か「1番括弧を抜けた小節（括弧外）」。
      // '2'/'3' 決め打ちだと `number="2,3"` のようなカンマ表記や、3番以降の括弧、
      // 明示的な2括弧の無い譜面で探索が末尾まで走り、以降の小節が丸ごと脱落する。
      let j = i + 1;
      let past1 = m.stopsEnding['1']; // 開始小節が stop も兼ねる単一小節の1番括弧
      while (j < info.length) {
        const mj = info[j];
        if (Object.keys(mj.startsEnding).some((n) => n !== '1')) break;
        if (past1 && !mj.startsEnding['1']) break;
        if (mj.stopsEnding['1']) past1 = true;
        j++;
      }
      if (j < info.length) {
        i = j;
        continue;
      }
      // 末尾まで再開点が見つからない場合は skip せず素通しする（曲の切り捨て防止）。
      // 素通しでは1番括弧を再度鳴らすが、以降の小節を丸ごと落とすよりは安全。
    }
    if (m.fwdRepeat) repeatStartIdx = i;
    order.push(i);
    // Fine — only stops the piece on the post-D.C./D.S. pass.
    if ((dcFired || dsFired) && m.fine) break;
    // To Coda — only on the post-D.C./D.S. pass.
    if ((dcFired || dsFired) && m.tocoda && codaIdx >= 0) {
      i = codaIdx;
      continue;
    }
    if (m.bwdRepeat && !repeatTaken.has(repeatStartIdx)) {
      repeatTaken.add(repeatStartIdx);
      i = repeatStartIdx;
      continue;
    }
    if (m.dacapo && !dcFired) {
      dcFired = true;
      repeatTaken.clear();
      repeatStartIdx = 0;
      i = 0;
      continue;
    }
    if (m.dalsegno && !dsFired && segnoIdx >= 0) {
      dsFired = true;
      repeatTaken.clear();
      repeatStartIdx = segnoIdx;
      i = segnoIdx;
      continue;
    }
    i++;
  }
  return order;
}

/**
 * Re-time a per-measure note list following the playback order. Returns
 * a flat array sorted by time, with `cursorJump` annotated on the first
 * note of each non-sequential measure transition (back-jumps, forward-
 * skips, D.C./D.S. landings).
 *
 * Both `timing.startSec` and `timing.durSec` are required and must be
 * parallel to the score's measure list. The legacy shell's
 * OSMD-shaped fallback (reading `m.TempoInBPM` / `m.Duration.realValue`)
 * is intentionally NOT pulled into core — that's an OSMD-coupling the
 * caller can handle before delegating here.
 */
export function expandNotesByPlaybackOrder<N extends PlaybackOrderNote>(
  baseNotes: ReadonlyArray<N>,
  order: ReadonlyArray<number>,
  timing: SourceMeasureTiming
): ExpandedNote[] {
  const byMeasure = new Map<number, N[]>();
  for (const n of baseNotes) {
    let arr = byMeasure.get(n.measureIdx);
    if (!arr) {
      arr = [];
      byMeasure.set(n.measureIdx, arr);
    }
    arr.push(n);
  }

  const expanded: ExpandedNote[] = [];
  let cumTime = 0;
  let prevMIdx = -1;
  for (const mIdx of order) {
    const measureNotes = byMeasure.get(mIdx) ?? [];
    const mStart = timing.startSec[mIdx] ?? 0;
    const isJump = prevMIdx >= 0 && mIdx !== prevMIdx + 1;
    for (let j = 0; j < measureNotes.length; j++) {
      const n = measureNotes[j];
      expanded.push({
        midi: n.midi,
        hand: n.hand,
        timeSec: cumTime + (n.timeSec - mStart),
        durSec: n.durSec,
        measureIdx: mIdx,
        inBarQuarters: n.inBarQuarters,
        cursorJump: j === 0 && isJump ? mIdx : null,
      });
    }
    cumTime += timing.durSec[mIdx] ?? 0.5;
    prevMIdx = mIdx;
  }
  expanded.sort((a, b) => a.timeSec - b.timeSec || a.midi - b.midi);
  return expanded;
}

/**
 * Map each SOURCE measure index to its start time on the EXPANDED
 * (repeat-unfolded) timeline — the cumulative seconds at the measure's
 * FIRST playback occurrence.
 *
 * Section boundaries are defined by source-measure index, but the notes
 * they slice live on the expanded timeline. Using the source-clock
 * measure start (pre-repeat) makes every boundary after the first
 * repeat land too early — section B inherits the tail of section A's
 * repeat and loses its own end. This function produces the table that
 * keeps `buildSectionsFromDefs` on the same clock as the notes.
 *
 * Shares the exact cumulative walk of `expandNotesByPlaybackOrder`
 * (cumTime += durSec[mIdx]) so the two never drift. Measures never
 * visited by `order` inherit the nearest prior visited value (or 0 at
 * the head) so a boundary always resolves.
 */
export function expandedMeasureStartSec(
  order: ReadonlyArray<number>,
  timing: SourceMeasureTiming
): number[] {
  const n = timing.startSec.length;
  const firstStart = new Array<number>(n).fill(-1);
  let cumTime = 0;
  for (const mIdx of order) {
    if (mIdx >= 0 && mIdx < n && firstStart[mIdx] < 0) {
      firstStart[mIdx] = cumTime;
    }
    cumTime += timing.durSec[mIdx] ?? 0.5;
  }
  // Fill unvisited measures with the nearest prior visited value.
  let last = 0;
  for (let i = 0; i < n; i++) {
    if (firstStart[i] < 0) firstStart[i] = last;
    else last = firstStart[i];
  }
  return firstStart;
}
