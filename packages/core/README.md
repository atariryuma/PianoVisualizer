# @piano/core

The platform-independent engine of Piano Visualizer: audio analysis, score
parsing, game and practice state, canvas drawing helpers, and UI strings.
Consumed by `@piano/web` (which is also what the iOS app ships).

| Folder     | Holds                                                               |
| ---------- | ------------------------------------------------------------------- |
| `audio/`   | pitch (YIN), onset, harmonicity, chord detection, software AGC      |
| `library/` | MusicXML metadata, auto-sectioning, repeats, user-song storage      |
| `state/`   | flow, practice progress and judgement, stamps, sync merge, input    |
| `render/`  | drawing for lane, keyboard, particles, background; performance tier |
| `i18n/`    | strings (en / jp / de)                                              |
| `input/`   | MIDI adapter types                                                  |

```bash
pnpm --filter @piano/core test
pnpm --filter @piano/core typecheck
pnpm --filter @piano/core build      # tsc → dist/
```

## Conventions

- **No DOM globals at module top level.** Take `Document`,
  `CanvasRenderingContext2D`, storage and clocks as arguments, so every module
  runs under Node in tests.
- **Pure functions where possible.** Reducers over setters.
- **No third-party runtime dependencies.** Tone.js and OSMD are wired in by the
  web shell.
- Everything public is exported from `src/index.ts`.
