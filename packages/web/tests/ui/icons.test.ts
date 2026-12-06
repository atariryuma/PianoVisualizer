// @vitest-environment happy-dom
import { describe, it, expect, vi } from 'vitest';
import { ICONS, createIcon, hydrateIcons, iconHtml, setIconLabel } from '../../src/ui/icons';
import { iconsIn } from '../support/icons';

describe('icons', () => {
  it('draws every registered icon as a decorative, text-coloured SVG', () => {
    for (const name of Object.keys(ICONS) as Array<keyof typeof ICONS>) {
      const svg = createIcon(name);
      expect(svg.getAttribute('stroke'), name).toBe('currentColor');
      expect(svg.getAttribute('aria-hidden'), name).toBe('true');
      expect(svg.childElementCount, name).toBeGreaterThan(0);
      expect(svg.classList.contains('icon-' + name), name).toBe(true);
    }
  });

  it('iconHtml is the same drawing as markup', () => {
    expect(iconHtml('close')).toContain('icon-close');
    expect(iconHtml('close')).toContain('<path');
  });

  it('setIconLabel replaces what the element held, with user text as text', () => {
    const el = document.createElement('button');
    el.textContent = 'old';
    setIconLabel(el, 'delete', '<b>x</b>');
    expect(iconsIn(el)).toEqual(['delete']);
    expect(el.textContent).toBe('<b>x</b>');
    expect(el.querySelector('b')).toBeNull();
    setIconLabel(el, 'play');
    expect(iconsIn(el)).toEqual(['play']);
    expect(el.textContent).toBe('');
  });

  it('hydrateIcons fills slots once and reports an unknown name', () => {
    document.body.innerHTML =
      '<span id="a" data-icon="home"></span><span id="b" data-icon="nope"></span>';
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    hydrateIcons(document);
    hydrateIcons(document);
    expect(iconsIn(document.getElementById('a'))).toEqual(['home']);
    expect(iconsIn(document.getElementById('b'))).toEqual([]);
    expect(warn).toHaveBeenCalled();
    warn.mockRestore();
  });
});
