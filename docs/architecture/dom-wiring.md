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
2. **Pass the bag, don't re-list it** — name the module's dom fields after the
   ids, then `dom: DOM` (or `pickDom(DOM, ...)` for a few). There is no literal
   to forget a key in. `shell-settings.ts` does this now; it used to spread the
   bag and override 8 renamed entries.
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

**The bag carries real element types (2026-12-06).** `DomBag` used to type every
entry as `HTMLElement`, so a module that needed an `HTMLInputElement` had to
cast, and call sites cast the whole `dom:` (`pickDom(...) as any`). Each entry
is now typed from its tag (`HTMLButtonElement`, `HTMLInputElement`,
`HTMLCanvasElement`, `HTMLElement` for the rest); the only cast is inside
`createDomBag`, and the audit checks every declared type against the tag in
`index.html`. No call site casts `dom:` any more.

`shell-settings` used to remap 8 fields the panel named differently
(`panel: DOM.settingsPanel`, ...). The panel's fields now carry the bag's ids,
so that call site is literally `dom: DOM`: the compiler, not a regex-based test,
guarantees every control the panel declares is wired. Prefer this shape for a
module that reads many controls: name the module's fields after the ids.
