// The app's icon set — one registry, one way to draw an icon.
//
// Controls used to carry emoji (⚙ 🏠 🎹 📜 🔄 🗑 …). An emoji cannot take the
// text colour, so it cannot show on / off / disabled; it is drawn by the OS,
// so the same button looked different on iPad, Windows and Android; and the
// same picture ended up meaning five things (🎹 was "MIDI keyboard", "welcome",
// "set a name", "calibrate" and "show the keys").
//
// The rule (CLAUDE.md → "Icons and emoji"):
//   1. a control or a status mark is a line icon from THIS file;
//   2. a heading or a label carries no emoji;
//   3. emoji stay only where the emoji is the content — stamps, seals,
//      avatars, celebration, the difficulty scale's own names.
// `icon-rule.test.ts` enforces all three.
//
// The drawings are Lucide's (ISC, see docs/LICENSES/README.md): 24x24, stroke
// `currentColor`, round caps. Only the icons named here are bundled — the
// imports are per icon, so the package's other ~2000 are tree-shaken away.
// To add one: import it, give it a name in ICONS, use that name. Name an icon
// after what it MEANS in this app (`sheet`, not `scroll-text`), so a control's
// meaning has exactly one picture and swapping the drawing is a one-line edit.

import {
  Bluetooth,
  BookOpen,
  CalendarDays,
  ChartColumn,
  Check,
  Clock,
  Cloud,
  CloudCheck,
  Crown,
  Download,
  Flame,
  House,
  LoaderCircle,
  Lock,
  Medal,
  Metronome,
  Mic,
  Music,
  Palette,
  Pause,
  Pencil,
  Piano,
  Play,
  Plus,
  RefreshCw,
  RotateCcw,
  Scissors,
  ScrollText,
  Settings,
  Sparkles,
  Star,
  Target,
  Trash2,
  TrendingUp,
  TriangleAlert,
  Trophy,
  Upload,
  X,
  type IconNode,
} from 'lucide';

/** Icon name → drawing. The name is the meaning; see the header. */
export const ICONS = {
  // navigation + window chrome
  settings: Settings,
  home: House,
  close: X,
  // transport
  play: Play,
  pause: Pause,
  restart: RotateCcw,
  // input
  keyboard: Piano,
  mic: Mic,
  bluetooth: Bluetooth,
  // practice
  sheet: ScrollText,
  tempo: Metronome,
  song: Music,
  finale: Crown,
  locked: Lock,
  // actions
  add: Plus,
  edit: Pencil,
  split: Scissors,
  delete: Trash2,
  refresh: RefreshCw,
  download: Download,
  upload: Upload,
  // status
  loading: LoaderCircle,
  warning: TriangleAlert,
  done: Check,
  cloud: Cloud,
  cloudSynced: CloudCheck,
  // places
  freePlay: Palette,
  noteColors: Palette,
  journal: BookOpen,
  results: ChartColumn,
  // numbers the player is shown
  star: Star,
  stamp: Medal,
  calendar: CalendarDays,
  streak: Flame,
  time: Clock,
  accuracy: Target,
  growth: TrendingUp,
  best: Trophy,
  highlight: Sparkles,
} as const satisfies Record<string, IconNode>;

export type IconName = keyof typeof ICONS;

export function isIconName(name: string): name is IconName {
  return Object.prototype.hasOwnProperty.call(ICONS, name);
}

const SVG_NS = 'http://www.w3.org/2000/svg';

/** One icon as an element. Decorative by default (`aria-hidden`): the control
 *  it sits in carries the name, through its text or its `aria-label`. */
export function createIcon(name: IconName, doc: Document = document): SVGSVGElement {
  const svg = doc.createElementNS(SVG_NS, 'svg');
  svg.setAttribute('class', 'icon icon-' + name);
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('fill', 'none');
  svg.setAttribute('stroke', 'currentColor');
  svg.setAttribute('stroke-width', '2');
  svg.setAttribute('stroke-linecap', 'round');
  svg.setAttribute('stroke-linejoin', 'round');
  svg.setAttribute('aria-hidden', 'true');
  svg.setAttribute('focusable', 'false');
  for (const [tag, attrs] of ICONS[name]) {
    const child = doc.createElementNS(SVG_NS, tag);
    for (const [key, value] of Object.entries(attrs)) {
      if (value != null) child.setAttribute(key, String(value));
    }
    svg.appendChild(child);
  }
  return svg;
}

/** The same icon as markup, for the few places that build a row with
 *  `innerHTML`. Contains no user text, so it is safe to concatenate. */
export function iconHtml(name: IconName, doc: Document = document): string {
  return createIcon(name, doc).outerHTML;
}

/** Make `el` show an icon followed by text (either may be omitted), replacing
 *  what it held. For controls whose label is set from code; a control whose
 *  label comes from `data-i18n` keeps the icon in a sibling element instead,
 *  because the i18n pass rewrites `textContent`. */
export function setIconLabel(el: Element, name: IconName | null, text = ''): void {
  const doc = el.ownerDocument;
  el.textContent = '';
  if (name) el.appendChild(createIcon(name, doc));
  if (text) {
    const span = doc.createElement('span');
    span.className = 'icon-label';
    span.textContent = text;
    el.appendChild(span);
  }
}

/** Fill every `<span data-icon="name">` under `root` with its drawing. The
 *  static icons of index.html are written that way so the markup stays
 *  readable; called once at boot, and idempotent. */
export function hydrateIcons(root: ParentNode = document): void {
  root.querySelectorAll<HTMLElement>('[data-icon]').forEach((host) => {
    const name = host.getAttribute('data-icon') ?? '';
    if (!isIconName(name)) {
      console.warn('[icons] unknown icon "' + name + '"');
      return;
    }
    if (host.firstElementChild?.classList.contains('icon')) return;
    host.textContent = '';
    host.appendChild(createIcon(name, host.ownerDocument));
  });
}
