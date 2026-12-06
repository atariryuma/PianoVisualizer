// Icons and emoji: the three rules, enforced.
//
//   1. a control or a status mark is a line icon from `ui/icons.ts`;
//   2. a heading or a label carries no emoji;
//   3. emoji stay only where the emoji is the content.
//
// Before this there were ~780 emoji in the app, 113 different ones, and the
// same picture meant five things. A rule that lives only in a document drifts
// back, so each place an emoji may appear is named here. To use a new emoji:
// decide it IS content (a stamp, a seal, an avatar, a celebration), then add
// it to the list it belongs to below. Anything else wants an icon.

import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { listSrc, readPkg, readSrc, stripComments } from '../support/source';
import { ICONS } from '../../src/ui/icons';

/** Emoji, as opposed to text symbols. `▶ ★ ☆ ✓ ✕ ✗ → ♪ ♩` are ordinary
 *  glyphs that take the text colour; ▶ is listed because Unicode also gives it
 *  an emoji form. */
const EMOJI = /(?!▶)\p{Extended_Pictographic}/gu;
const emojiIn = (text: string): string[] => [...new Set(text.match(EMOJI) ?? [])];

// ── Where emoji are content ─────────────────────────────────────────

/** String keys whose text IS a celebration, a seal, a level name or a face. */
const CONTENT_STRING_KEYS =
  /^(sumAllClear|tier2Title|tier3Title|songClearTitle|goalCelebrate|recapTitle|questAllClearFmt|trendBestYet|capstone\w+|rollupSealsFmt|selfAssessBtn\w+|difficulty\w+|stamp\w+)$/;

/** Source files that are tables of content, or never ship to a player. */
const CONTENT_FILES = [
  'ui/icons.ts', // the header quotes the emoji it replaced
  'shell/piano-config.ts', // encouragement tiers, stage names
  'shell/prefs-storage.ts', // the avatar choices
];
const DEV_ONLY = /^dev\//;

/** Per file: the emoji it may write, and why. */
const CONTENT_IN_CODE: Record<string, string> = {
  // 👑 marks the finale section and the full-song run wherever they are named.
  'practice/practice-timings.ts': '👑',
  'practice/result-card.ts': '👑',
  'practice/start-practice-section.ts': '👑',
  'practice/song-panel-render.ts': '👑',
  'shell/shell-i18n.ts': '👑',
  // Seals, the difficulty scale, and the unearned-stamp silhouette.
  'ui/journal-modal-tabs.ts': '👑💎🥇🥈🥉🌱🌿🌳🏔❓',
  'score/built-in-songs.ts': '🌱🌿🌳🏔🌸🥁', // difficulty glyphs + the songs' stored `icon`
  // `icon` is a stored field of a song record; it is no longer drawn.
  'library/bundled-library.ts': '🎼',
  'library/user-songs-store.ts': '🎵',
  // The avatar a player has not chosen yet.
  'shell/shell-ui.ts': '🎹',
  'ui/journal-modal.ts': '🎹',
  // A quest clearing is a celebration.
  'game/quest-state-update.ts': '✨',
};

describe('icons: the registry', () => {
  it('every data-icon in index.html names a registered icon', () => {
    const names = [...readPkg('index.html').matchAll(/data-icon="([^"]*)"/g)].map((m) => m[1]);
    expect(names.length).toBeGreaterThan(10);
    for (const name of names) expect(Object.keys(ICONS), name).toContain(name);
  });

  it('an icon slot is never the element i18n rewrites (it would erase the icon)', () => {
    const html = readPkg('index.html');
    expect(html).not.toMatch(/data-icon="[^"]*"[^>]*data-i18n="/);
    expect(html).not.toMatch(/data-i18n="[^"]*"[^>]*data-icon="/);
    // …nor a child of one: a data-i18n element holds text only.
    expect(html).not.toMatch(/data-i18n="[^"]*"[^>]*>\s*<span class="icon-slot"/);
  });
});

describe('emoji: only where the emoji is the content', () => {
  it('index.html has none outside the self-assessment faces', () => {
    const html = readPkg('index.html').replace(/<!--[\s\S]*?-->/g, '');
    const offenders = html
      .split('\n')
      .filter((line) => !/selfAssessBtn/.test(line))
      .flatMap((line) => emojiIn(line).map((e) => e + '  ← ' + line.trim().slice(0, 80)));
    expect(offenders).toEqual([]);
  });

  it('label strings have none; celebration, seal, level and face strings may', () => {
    const src = readFileSync(
      join(__dirname, '..', '..', '..', 'core', 'src', 'i18n', 'strings.ts'),
      'utf8'
    );
    const offenders: string[] = [];
    let key = '';
    for (const line of src.split('\n')) {
      const m = line.match(/^ {2}(\w+): \{/);
      if (m) key = m[1];
      if (!key || CONTENT_STRING_KEYS.test(key)) continue;
      if (/^\s*(\/\/|\*|\/\*)/.test(line)) continue;
      for (const e of emojiIn(line)) offenders.push(key + ' ' + e);
    }
    expect(offenders).toEqual([]);
  });

  it('code writes none, apart from the content each file is listed for', () => {
    const offenders: string[] = [];
    for (const file of listSrc()) {
      if (!file.endsWith('.ts') || DEV_ONLY.test(file) || CONTENT_FILES.includes(file)) continue;
      const allowed = CONTENT_IN_CODE[file] ?? '';
      for (const e of emojiIn(stripComments(readSrc(file)))) {
        if (!allowed.includes(e)) offenders.push(file + ' ' + e);
      }
    }
    expect(offenders).toEqual([]);
  });

  it('the allow-list names only files that exist (a moved file must not keep a stale entry)', () => {
    const files = listSrc();
    for (const file of [...Object.keys(CONTENT_IN_CODE), ...CONTENT_FILES]) {
      expect(files, file).toContain(file);
    }
  });
});
