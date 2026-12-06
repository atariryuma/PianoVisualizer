// The slices of OSMD that osmd-cursor touches, and the cursor's own public
// shape. Types only: narrow on purpose, to keep the deps bag small and the
// module decoupled from the library's full surface.

/** Subset of the OSMD instance we touch — narrow to keep the deps
 *  bag small + decouple from the lib's full surface. */
export interface OsmdInstanceRef {
  cursor?: OsmdCursorRef | null;
  Sheet?: {
    SourceMeasures?: Array<{
      AbsoluteTimestamp?: { realValue?: number; clone?: () => unknown };
    }>;
  } | null;
  /** OSMD zoom factor (1 = 100%). Diagnostics multiply OSMD's internal
   *  10-units coordinates by this to map to screen pixels. */
  zoom?: number;
  /** Layout-graph view of the score. `computeSystemIdx` walks
   *  `MeasureList[m][0].parentMusicSystem.Id` to identify the music
   *  system the cursor is currently on (the same chain OSMD's own
   *  `Cursor.update` uses for positioning). */
  GraphicalMusicSheet?: OsmdGraphicalSheetRef;
  /** Legacy alias of `GraphicalMusicSheet` — some OSMD builds expose
   *  the layout graph under `.graphic` instead. */
  graphic?: OsmdGraphicalSheetRef;
}

/** Minimal layout-graph shape: a matrix of staves indexed by
 *  source-measure → staff. */
export interface OsmdGraphicalSheetRef {
  MeasureList?: Array<Array<OsmdGraphicalMeasureRef | undefined> | undefined>;
}

export interface OsmdGraphicalMeasureRef {
  parentMusicSystem?: OsmdMusicSystemRef;
}

/** A music system = one row of staves laid out at the same vertical
 *  position. `Id` / `id` differ across OSMD versions; both are read. */
export interface OsmdMusicSystemRef {
  Id?: number;
  id?: number;
  PositionAndShape?: { AbsolutePosition?: { y?: number } };
  StaffLines?: Array<OsmdStaffLineRef | undefined>;
}

export interface OsmdStaffLineRef {
  PositionAndShape?: { RelativePosition?: { y?: number } };
  StaffHeight?: number;
}

/** OSMD cursor surface — only the bits we read/call. */
export interface OsmdCursorRef {
  iterator?: OsmdIteratorRef;
  /** OSMD positions a bare `<img>` / overlay element as the visible
   *  cursor bar; we read its viewport rect for scroll math and patch
   *  its `style.top` / `style.height` to cover noteheads outside the
   *  staff lines (see `stretchCursorToNotes`). */
  cursorElement?: HTMLElement;
  reset?(): void;
  show?(): void;
  hide?(): void;
  /** Re-runs the visual position math against the current iterator
   *  state. Called after we swap `iterator` so the cursor element
   *  follows the freshly-seeded position; with `cursorOptions.follow:
   *  true` it also scrolls the container to keep the cursor in view. */
  update?(): void;
  GNotesUnderCursor?(): OsmdGraphicalNote[];
  NotesUnderCursor?(): OsmdGraphicalNote[];
  /** OSMD's per-version `next()` — advances the iterator a single
   *  voice-entry. Used by the test fixture's default `next` builder. */
  next?(): void;
}

export interface OsmdIteratorRef {
  endReached: boolean;
  CurrentMeasureIndex: number;
  currentTimeStamp: { realValue: number };
  /** Repetition index (which iteration of a repeat block). OSMD names
   *  this `currentRepetitionIndex` in some versions and
   *  `CurrentRepetitionIndex` in others — both optional. */
  currentRepetitionIndex?: number;
  CurrentRepetitionIndex?: number;
}

/** Minimal graphical-note shape we touch — `getSVGGElement` returns
 *  the <g> wrapping the notehead + stem + accidentals + ledger lines.
 *  The parent chain (voice entry → staff entry → measure) is walked
 *  by `_diagCursorPos` to compare the highlighted note's measure +
 *  system against the cursor's. All optional — older builds may not
 *  expose every link. */
export interface OsmdGraphicalNote {
  getSVGGElement?(): SVGGElement | null;
  parentVoiceEntry?: {
    parentStaffEntry?: {
      parentMeasure?: {
        MeasureNumber?: number;
        measureListIndex?: number;
        parentMusicSystem?: OsmdMusicSystemRef;
      };
    };
  };
}

/** Coordinates the cursor walks toward. */
export interface CursorTarget {
  measureIdx: number;
  inBarQuarters: number;
}

/** Constructors we need from the OSMD library to drive the cursor by
 *  sheet timestamp (the musicxml-player pattern). Typed loosely — the
 *  OSMD types are version-volatile and we only call constructors. */
export interface OsmdLibRef {
  /** `new MusicPartManagerIterator(sheet, startTimestamp?, endTimestamp?)`.
   *  When `EngravingRules.CursorIgnoreRepetitions` is false, the
   *  constructor walks from sheet start to startTimestamp, taking
   *  back-jumps at repeat ends — the iterator lands at the correct
   *  repeat iteration without us tracking it. */
  MusicPartManagerIterator?: new (
    sheet: unknown,
    startTimestamp?: unknown,
    endTimestamp?: unknown
  ) => unknown;
  /** `new Fraction(numerator, denominator)`. */
  Fraction?: new (numerator: number, denominator?: number) => unknown;
}

export interface OsmdCursorDeps {
  /** Read at every call so a song-swap mid-run resolves to the
   *  right OSMD instance. */
  getOsmd: () => OsmdInstanceRef | null;
  /** Returns the imported OSMD library namespace. Required for
   *  setCursorToNote — the cursor is driven by sheet timestamp via
   *  `new MusicPartManagerIterator(sheet, ts)`. When unavailable
   *  (test fixtures), setCursorToNote is a no-op. */
  getLib?: () => OsmdLibRef | null | undefined;
  /** Highlight color — defaults to pink that contrasts with the
   *  gold cursor + black notes. */
  highlightFill?: string;
  /** 診断ログ（[CURSOR-SCROLL]/[DIAG-CURSORPOS]/[DIAG-OVERLAY]）を出すか。
   *  = shell の remoteLogEnabled。false（本番/ネイティブ）では 3 つの診断関数を
   *  即 return し、console.log も getBoundingClientRect の強制同期レイアウトも
   *  走らせない（カーソル移動という練習ホットパスのコストを削る）。 */
  diagEnabled?: boolean;
}

export interface OsmdCursor {
  resetToStart(): void;
  clearHighlights(): void;
  highlightCurrentNotes(): void;
  setCursorToNote(target: CursorTarget): void;
  /** Re-paint the custom SVG-ground-truth cursor overlay against the
   *  current cursor position. Call after window resize / OSMD re-
   *  render / zoom change to keep the overlay aligned. Cheap +
   *  idempotent — does nothing in non-DOM environments or when the
   *  cursor has no notes. */
  repaintCustomCursor(): void;
}

export interface RectLike {
  top: number;
  bottom: number;
  left?: number;
  right?: number;
}
