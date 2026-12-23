# Music Shader: notes for coding agents

Browser music visualizer: TypeScript + raw WebGL2 + Vite. See README.md, ARCHITECTURE.md, TWEAKING.md.

## Commands

- `just check`: typecheck + eslint + vitest, half of it in the installed Chrome (run before ending a turn; prek runs the same)
- `just coverage`: vitest with v8 line coverage over all of `src/`; CI fails below the floor in `vite.config.ts`
- `just dev`: dev server on 127.0.0.1:5173; reachable from Windows Chrome via WSL localhost forwarding
- `just shot ...`: headless SwiftShader stills / contact sheets / export test against the dev server.
  The only way to *see* a shader change from WSL (no GPU here). See the header of tools/shot.ts.
- `just analyze <mp3> --png out/x.png`: analysis strip chart for tuning detectors
- Start-up speed: `#welcome` is in `index.html` and readable before the scripts run (`data-ready` on `<html>` marks its buttons as working).
  `Player` opens the audio device, and `Program` waits for the shader compiler, only on first use. Keep all three that way.
- `just smoke`: every scene compiles and draws a frame (headless; needs `just dev`). CI runs it on the build.
- `just scenes-png [t]`: regenerate the README's `docs/scenes.png` (one labelled still per scene; needs `just dev`).
  Rerun it after adding a scene.
- `just build && just preview` then `just lighthouse [url] [runs]`: Lighthouse mobile perf, median of N runs.
  Headless Chrome has no GPU, so the welcome backdrop doesn't animate there (`?backdrop` forces it).
- `just lighthouse-floor`: build, then fail under the floors in `tools/lighthouse-floor.ts` (`FLOORS`: performance 96, the rest 100; median of 3 mobile
  runs after a warm-up). `.github/workflows/lighthouse.yml` runs it on PRs. Same script as tarn's `scripts/lighthouse.ts`.
- Pass args with spaces straight to node (`node tools/shot.ts --track "Name [x].mp3"`): `just` re-splits them.

## Conventions

- Two TypeScripts: `tsc` is TypeScript 7 (`@typescript/native`); `typescript` is an alias of TypeScript 6, only for typescript-eslint, which needs its API.
  Drop the alias once typescript-eslint accepts `typescript` 7.
- Imports use explicit `.ts` extensions (Node runs tools/*.ts with type stripping; no enums or parameter properties).
- `src/analysis/` must stay DOM-free: it runs in Node tests and in a Web Worker.
- Offline and live analysis share detector constants via `src/analysis/bands.ts` (drums) and
  `src/analysis/pitch.ts` (melody/voice). Change both behaviours together.
- Analyses are cached in IndexedDB: bump `ANALYSIS_VERSION` (`src/analysis/types.ts`) whenever analysis output changes.
- Shaders: linear HDR out, dark frames with bright structure; scene uniforms come from `common.glsl`;
  scene params are `uniform float p_<key>` declared in the scene and listed in `scenes/index.ts`.
- Settings are plain JSON (`src/settings.ts`); every slider's range lives there.
- Tests: vitest with `it.each` tables; synthetic audio from `src/analysis/test-signals.ts`.
  `*.browser.test.ts` run in the installed headless Chrome (software WebGL, fake mic; helpers in `src/test-browser.ts`),
  the rest in Node. Only one half: `npx vitest run --project node` (fast) or `--project browser`.
- `out/` is scratch output (gitignored).
