---
name: before-pr
description:
  Pre-PR self-review checklist. Run this before opening a PR (draft or
  otherwise) so review cycles stay short.
---

# before-pr

1. **`pnpm verify` is green.** Paste the tail of the output in the PR if
   anything was flaky. Never `it.skip` to get there.
2. **Read your own diff** (`git diff main...HEAD`). Remove debug logging,
   commented-out code and unrelated reformatting.
3. **New control in `index.html`?** It needs all five places (see CLAUDE.md "DOM
   wiring"); `dom-wiring.test.ts` must still pass.
4. **New UI string?** All three languages (`en`, `jp`, `de`) in
   `packages/core/src/i18n/strings.ts`. Momentary judgement words stay English.
5. **New field in saved progress or prefs?** A merge rule in `progress-merge.ts`
   (progress) or a decision about `SYNCED_PREF_KEYS` (prefs), plus the prefs
   accept-list so it survives a reload.
6. **Banned-list check** (CLAUDE.md "Gamification"): no timers, ranks, random
   rewards, shame copy, endless bars, or perfection-gated rewards.
7. **Privacy check:** no new network endpoint, SDK, analytics or permission. If
   one is unavoidable, `docs/PRIVACY.md` and `public/privacy.html` change in the
   same PR.
8. **New bundled score?** It went through `scripts/gen-library-scores.mjs` and
   `docs/LICENSES/README.md` (see the `add-song-to-library` skill).
9. **Layout change?** Checked at iPad mini landscape size (about 1133×744), not
   only on a large screen.
10. **User-visible change?** The PR says whether an iOS rebuild
    (`pnpm deploy:ios`) is needed for it to reach the device.
11. **Docs:** a rule that future work must follow goes in `CLAUDE.md` (short);
    the story of how it was found goes in `docs/architecture/`.
12. Commits follow Conventional Commits; the PR uses the template.
