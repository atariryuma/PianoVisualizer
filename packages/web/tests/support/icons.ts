// What a control shows, for tests: the names of the icons inside it, in order.
// Icons are SVG and have no text, so `textContent` says nothing about them.

export function iconsIn(el: Element | null | undefined): string[] {
  if (!el) return [];
  return Array.from(el.querySelectorAll('svg.icon')).map((svg) => {
    const cls = Array.from(svg.classList).find((c) => c.startsWith('icon-'));
    return cls ? cls.slice('icon-'.length) : '';
  });
}
