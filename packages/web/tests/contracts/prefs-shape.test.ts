// The preferences have two declarations: `PrefsShape` (what is persisted and
// sanitized, prefs-storage.ts) and `InitialPrefs` (the live object the shell
// passes around, practice-state-init.ts). A key that is persisted but missing
// from the live type still works at run time, so nothing complained while the
// Pianist Card's three keys were read through `prefs as any` in a dozen places.
// This keeps the live type a superset of the persisted one.

import { describe, it, expect } from 'vitest';
import { readSrc } from '../support/source';

function keysOf(src: string, name: string): string[] {
  const block = src.match(new RegExp(`export interface ${name} \\{([\\s\\S]*?)\\n\\}`));
  expect(block).not.toBeNull();
  return [...(block as RegExpMatchArray)[1].matchAll(/^ {2}(\w+)\??:/gm)].map((m) => m[1]);
}

describe('prefs types', () => {
  it('the live prefs type declares every persisted key', () => {
    const persisted = keysOf(readSrc('prefs-storage.ts'), 'PrefsShape');
    const live = new Set(keysOf(readSrc('practice-state-init.ts'), 'InitialPrefs'));
    expect(persisted.length).toBeGreaterThan(15);
    expect(persisted.filter((k) => !live.has(k))).toEqual([]);
  });

  it('the shell does not read prefs through a cast', () => {
    expect(readSrc('shell-ui.ts')).not.toMatch(/prefs as any/);
  });
});
