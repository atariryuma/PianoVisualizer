# DOM wiring

> Background and history for a rule summarised in
> [`CLAUDE.md`](../../CLAUDE.md). The rules there are binding; this file
> explains why they exist and how they were found. Moved here verbatim on
> 2026-12-05.

## Silently dead controls (2026-07-25)

Adding one control touches **five** places: `index.html`, the `DomBag`
interface, `DOM_BAG_IDS`, the consuming module's own `*Dom` interface, and the
wiring at the `createXxx({ dom: ... })` call site. Miss the fifth and **nothing
complains** — the module's field is optional, the read is
`deps.dom.x?.addEventListener(...)`, and ~28 call sites still end in
`} as any)`, which disables deps type-checking outright. The control compiles,
ships, passes every unit test, and is inert on the device.

Three real instances existed:

- the judgement-strictness segment — added everywhere except the call site,
- `resExtra` / `resExtraRow` — so the "よけいな音 n" row below had **never**
  rendered,
- `connectBleMidi` declared `() => void` while settings-panel calls `.finally()`
  on its result (harmless only because the implementation is `async`).

Guards now in place, in order of preference:

1. **[`dom-wiring.test.ts`](../../packages/web/tests/contracts/dom-wiring.test.ts)**
   — a source-level audit: for every `createXxx` call site that builds a DOM
   bag, every field the target module declares AND reads must be provided. It
   found all three above, and it is itself guarded (it asserts it matched ≥5
   call sites, so a refactor can't make it pass by matching nothing).
2. **Spread the bag** — `dom: { ...DOM, ...renamedOnly }`. Identity-named
   controls then wire themselves forever; only genuinely renamed entries are
   listed. `shell-settings.ts` does this now.
3. **Don't mark a shipped control optional.** `judgeEasy: HTMLElement | null`
   (required, nullable) makes the compiler point at the call site that forgot
   it; `judgeEasy?:` does not. Reserve `?:` for genuinely conditional DOM.
4. **Prefer removing `} as any)`** over adding to it. Removing it from
   `createSettingsPanel` immediately surfaced two real type errors it had been
   hiding, and again later: after `getNativeAudioLatencyMs` became async, the
   only reason the sync consumer still compiled was the `as any` at
   `createStartPracticeSection`. The last 29 were removed on 2026-12-06 and the
   audit now fails on a new one. That pass found: two arguments no module read
   (`getMidiInput` to the game-state deps, `songProg` to the practice flow), a
   performance tier declared as a number while it is a name, state fields typed
   `unknown` (`sectionNotes`, `progress`, `_lastSummary`), and two charts (the
   growth chart, the session radar) that would have thrown if the browser
   refused a 2D context.

**Known gap, deliberately deferred.** `dom:` is still cast on its own at many
call sites (`pickDom(...) as any`), because `DomBag` types every entry as
`HTMLElement`, so any module needing an `HTMLInputElement` must cast — and
`shell-settings` still hand-remaps 8 non-identity-named fields, so "just spread
the bag" cannot yet be the mechanical rule everywhere. The deep fix is to
declare real element types in `DomBag` (one cast inside `createDomBag`) and
rename those 8 module fields to the bag's ids; then every call site is literally
`dom: DOM`, with the compiler — not a regex-based test — giving the guarantee.
That touches every call site and wants its own pass.
