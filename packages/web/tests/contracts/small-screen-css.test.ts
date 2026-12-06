// The practice top bar must be able to use the whole screen width.
//
// An absolutely positioned box with `left: 50%` is shrink-to-fit inside the
// remaining half of its container, so with `left: 50%; transform:
// translateX(-50%)` the pill wrapped at half the screen whatever max-width said.
// That fits on a 12.9" iPad and drops the ✕ to a second row on an iPad mini.
// happy-dom does no layout, so this pins the rule at source level.

import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { readCss } from '../support/source';

const css = readCss();

function ruleBody(selector: string): string {
  const start = css.indexOf(`\n${selector} {`);
  expect(start, `rule ${selector} not found`).toBeGreaterThanOrEqual(0);
  const body = css.slice(start, css.indexOf('\n}', start));
  return body.replace(/\/\*[\s\S]*?\*\//g, '');
}

describe('#practiceTopBar centring', () => {
  const body = ruleBody('#practiceTopBar');

  it('does not centre with left: 50%, which caps the pill at half the screen', () => {
    expect(body).not.toMatch(/left:\s*50%/);
    expect(body).not.toMatch(/translateX\(-50%\)/);
  });

  it('centres with auto margins across the full width', () => {
    expect(body).toMatch(/left:\s*0;/);
    expect(body).toMatch(/right:\s*0;/);
    expect(body).toMatch(/margin-inline:\s*auto;/);
    expect(body).toMatch(/width:\s*fit-content;/);
  });
});

// Centring an overflowing flex column with `justify-content: center` pushes its
// top above the box, where no scroll can reach it: the title slid under the
// status bar on an iPad mini and on a portrait iPhone.
describe('#startScreen overflow', () => {
  const body = ruleBody('#startScreen');

  it('scrolls instead of clipping when the content is taller than the screen', () => {
    expect(body).toMatch(/justify-content:\s*flex-start;/);
    expect(body).toMatch(/overflow-y:\s*auto;/);
    expect(body).toMatch(/touch-action:\s*pan-y;/);
    expect(body).toMatch(/var\(--safe-top\)/);
  });

  it('centres with auto margins, which collapse when there is no room', () => {
    expect(ruleBody('#startScreen h1')).toMatch(/margin-top:\s*auto;/);
    expect(ruleBody('#startScreen::after')).toMatch(/margin-top:\s*auto;/);
  });
});

// ▶ Start used to be the last thing in one long scrolling card: below the fold
// on an iPad mini, so starting a section took a scroll every time. The card is
// now three bands and only the middle one scrolls.
describe('song panel: Start stays on screen', () => {
  it('the card itself does not scroll; its body does', () => {
    const card = ruleBody('.song-card');
    expect(card).toMatch(/flex-direction:\s*column;/);
    expect(card).toMatch(/overflow:\s*hidden;/);
    expect(card).not.toMatch(/overflow-y:\s*auto/);
    const body = ruleBody('.song-body');
    expect(body).toMatch(/overflow-y:\s*auto;/);
    expect(body).toMatch(/min-height:\s*0;/);
    expect(ruleBody('.song-foot')).toMatch(/flex:\s*none;/);
  });

  it('the scrolling band is in the pan-y tier (a scroller with no touch-action cannot be swiped)', () => {
    const noComments = css.replace(/\/\*[\s\S]*?\*\//g, '');
    expect(noComments).toMatch(
      /\.song-body,[^{]*\{\s*touch-action:\s*pan-y;\s*overscroll-behavior:\s*contain;/
    );
  });

  it('Start and Back live in the foot, outside the scrolling band', () => {
    const html = readFileSync(join(__dirname, '..', '..', 'index.html'), 'utf8');
    const foot = html.slice(html.indexOf('class="song-foot"'));
    const body = html.slice(html.indexOf('class="song-body"'), html.indexOf('class="song-foot"'));
    expect(foot).toContain('id="songStart"');
    expect(foot).toContain('id="songBack"');
    expect(body).not.toContain('id="songStart"');
    expect(body).toContain('id="sectionList"');
  });
});

// The title screen: songs are the shelf, and ✕ on an added song exists only in
// the shelf's edit mode. It used to sit on every tile, 8 px from the label, so
// a tap meant for the song could land on delete.
describe('title screen shelf', () => {
  const noComments = css.replace(/\/\*[\s\S]*?\*\//g, '');

  it('hides the delete button outside edit mode', () => {
    expect(noComments).toMatch(
      /#userSongList:not\(\.editing\) \.practice-song-tile-wrap > \.my-remove\s*\{\s*display:\s*none;/
    );
  });

  it('the glow behind the title adds no scroll height (fixed, not absolute)', () => {
    const glow = ruleBody('#startScreen::before');
    expect(glow).toMatch(/position:\s*fixed;/);
  });

  it('songs come before free play and the journal, with the edit toggle in the shelf head', () => {
    const html = readFileSync(join(__dirname, '..', '..', 'index.html'), 'utf8');
    const grid = html.slice(
      html.indexOf('id="modeButtons"'),
      html.indexOf('id="libraryMasteryStrip"')
    );
    const at = (needle: string): number => {
      const i = grid.indexOf(needle);
      expect(i, needle).toBeGreaterThanOrEqual(0);
      return i;
    };
    expect(at('id="songEditToggle"')).toBeLessThan(at('data-song="fur_elise"'));
    expect(at('data-song="alla_turca"')).toBeLessThan(at('id="userSongList"'));
    expect(at('id="userSongList"')).toBeLessThan(at('id="addSongBtn"'));
    expect(at('id="addSongBtn"')).toBeLessThan(at('id="startBtn"'));
    expect(at('id="startBtn"')).toBeLessThan(at('id="journalBtn"'));
  });
});

// During a section the top bar's ✕ is the way out (back to the song panel). The
// corner Home button beside it was a second, different exit two centimetres
// away; it stays everywhere else.
describe('one exit from a practice section', () => {
  it('hides the corner Home button while the practice HUD is up', () => {
    expect(css).toMatch(/body:has\(#practiceHud\.visible\) #homeBtn \{\s*display: none;/);
  });
});

// Every settings section belongs to exactly one tab, and every tab has one.
describe('settings tabs', () => {
  const html = readFileSync(join(__dirname, '../../index.html'), 'utf8');
  const panel = html.slice(html.indexOf('id="settingsPanel"'), html.indexOf('id="playTime"'));
  it('leaves no section outside a tab and no tab empty', () => {
    const tabs = [...panel.matchAll(/data-settings-tab="(\w+)"/g)].map((m) => m[1]);
    const panes = [...panel.matchAll(/data-settings-pane="(\w+)"/g)].map((m) => m[1]);
    expect(tabs).toEqual(['display', 'sound', 'input', 'data']);
    expect([...new Set(panes)].sort()).toEqual([...tabs].sort());
    expect((panel.match(/class="settings-section"(?! data-settings-pane)/g) ?? []).length).toBe(0);
  });
});

// Five actions on a 480 px card: the row wraps, a label does not.
describe('result card actions', () => {
  it('keeps each label on one line and lets the row wrap', () => {
    expect(ruleBody('.result-actions')).toMatch(/flex-wrap:\s*wrap;/);
    const btn = ruleBody('.result-actions button');
    expect(btn).toMatch(/white-space:\s*nowrap;/);
    expect(btn).not.toMatch(/min-width:\s*0;/);
  });

  it('does the same for the self-assessment faces', () => {
    expect(ruleBody('.self-assess-btns')).toMatch(/flex-wrap:\s*wrap;/);
    expect(ruleBody('.self-assess-btns button')).toMatch(/white-space:\s*nowrap;/);
  });
});

// On a phone the bar spans the screen; it has to stop short of the gear in the
// corner, which used to sit on top of the restart button.
describe('practice top bar on a phone', () => {
  it('reserves the top-right corner for the settings button', () => {
    const phone = css.slice(css.indexOf('@media (max-width: 520px) {\n  #practiceTopBar {'));
    const body = phone.slice(0, phone.indexOf('\n  }'));
    expect(body).toMatch(
      /right:\s*calc\(max\(16px, var\(--safe-right\)\) \+ var\(--tap-min\) \+ 8px\);/
    );
    expect(body).toMatch(/margin-inline:\s*0;/);
  });
});

// The sync chip is a status mark in the corner stack, not a row under
// "Continue". Like the other corner controls it takes its row from the token.
describe('title cloud chip', () => {
  it('the title starts below the corner row on a portrait phone', () => {
    expect(ruleBody("body[data-layout='phone-portrait'] #startScreen")).toMatch(
      /padding-top:\s*calc\(var\(--stack-row1\) \+ var\(--tap-min\) \+ 8px\);/
    );
  });

  const body = ruleBody('.title-cloud-chip');
  it('sits on row 1 of the corner stack, left of the settings button', () => {
    expect(body).toMatch(/position:\s*fixed;/);
    expect(body).toMatch(/top:\s*var\(--stack-row1\);/);
    expect(body).toMatch(
      /right:\s*calc\(max\(16px, var\(--safe-right\)\) \+ var\(--tap-min\) \+ 8px\);/
    );
  });
});
