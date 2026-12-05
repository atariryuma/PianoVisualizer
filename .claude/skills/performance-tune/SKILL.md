---
name: performance-tune
description:
  Adjust PERF_PROFILE / particle caps / shadowBlur for a newly-supported device
  tier. Use when a user reports stuttering on a specific iPad/Android, or when
  supporting a new device class (e.g., iPad mini 7).
---

# performance-tune

`detectPerfTier()` picks `low` / `mid` / `high`; `PERF_PROFILES` maps the tier
to particle caps, shadowBlur, ambient density and background stars. Both live in
**one** place: `packages/core/src/render/perf-tier.ts`. The shell applies the
profile in `packages/web/src/shell/shell-viewport.ts`.

## 1. Measure before changing anything

- Force a tier to see whether the tier is the problem:
  `localStorage.pianoViz_perfTier = 'low'` (or `mid` / `high`), then reload.
- `pnpm --filter @piano/web bench` runs the headless frame-time benchmark; run
  it before and after, and quote both numbers.
- On a device, the debug overlay (⚙ → その他 → デバッグ表示) shows the live
  values. For an iPad, attach Safari's Web Inspector from the Mac.

## 2. Find the cost

| Symptom                           | Likely cause          | Lever                             |
| --------------------------------- | --------------------- | --------------------------------- |
| Drops during a big chord          | too many particles    | `maxParticles3D`                  |
| Smooth, but stutters on each note | `shadowBlur`          | `shadowBlur: false`               |
| Stutter with nothing happening    | background stars      | `bgStarCount`                     |
| Slow only in practice mode        | lane or score drawing | profile in the lane, not the tier |

## 3. Change it

- Wrong tier for a device → adjust `detectPerfTier()`.
- Right tier, too heavy → adjust that tier's row in `PERF_PROFILES`.
- Add a case to `packages/core/tests/perf-tier.test.ts` for the device.

## 4. Rules

- Do not lower quality for everyone to fix one device; that is what tiers are
  for.
- `prefers-reduced-motion` is honoured through `reduceProfile()`; keep it.
- No per-frame allocation in the render path (see CLAUDE.md "Rendering").
- Confirm on the real device with `pnpm deploy:ios`; a desktop benchmark alone
  does not prove an iPad fix.
