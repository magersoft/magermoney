# 0020 — One WebGL scene per screen, drawn with Three.js over a flat drawing

Status: proposed · 2026-12-27

## Context

The owner wants the app to be noticeably more alive and named Three.js,
PixiJS and WebGL. The app is a PWA that is opened for a few seconds, many
times a day, often on a phone and sometimes with no connection. What it is
opened for is a number. A picture may not make that number later, less
certain or harder to read.

The direction chosen («Вал», `docs/design/direction.md`) draws money as a
turned metal shaft: lit bodies of revolution with a bevel, a knurled edge
and a shadow. One body, up to 41 parts drawn as instances of one mesh, two
shaders of our own, no textures.

The budget set for it:

- the entry chunk grows by 5 KB gzip at most, the lazy part weighs 180 KB
  gzip at most;
- amounts and controls work before the scene, without WebGL, after a lost
  context and offline;
- one context per screen, no frames at rest, in a hidden tab or off screen;
- about 50 fps on a phone at 4x CPU slowdown, no task over 50 ms once the
  scene has started.

## Decision

- **Three.js**, imported by name from `three` in one place,
  `apps/web/src/shared/shaft/engine/`. That folder is reached only through
  the dynamic import in `shared/shaft/loan.ts`.
  `apps/web/test/shaft-boundary.test.ts` fails if anything else imports it.
- **One engine for the whole app.** It is made once and lent to one stage at
  a time; its canvas moves from screen to screen. A second stage takes it
  and the first one goes back to its drawing.
- **The flat drawing is the picture, the scene is an upgrade.** Both are
  made from the numbers `shared/shaft/layout.ts` returns, so they cannot
  disagree. The drawing is plain HTML and CSS and is there with the first
  paint. No WebGL, a chunk that did not arrive, data saving or a lost
  context all mean the same thing: the drawing stays, or comes back.
- **Frames only while something moves.** Springs drive the scene; when the
  last one rests, no frame is asked for. A stage that is off screen or in a
  hidden tab is put to sleep, and what changed meanwhile plays when it is
  seen again. Reduced motion draws one still frame.
- **Nothing in the canvas is text.** The stage is `aria-hidden`, every
  amount and label is in the DOM, and the canvas takes no keyboard. The
  screen owns the real control.
- **Floats are allowed here and stop here.** `layout.ts` takes weights that
  have lost their currency and precision. No number from it is shown
  (ADR 0001).
- **Hiding amounts is a property of the stage.** `masked` replaces the body
  with one that has equal parts, so the picture tells nothing the text was
  asked not to.

## Measurements

Production build, gzip -9, against `main` at 044b59f:

|                                |    Before |     After |        Budget |
| ------------------------------ | --------: | --------: | ------------: |
| Entry chunk                    | 378,737 B | 381,127 B | +5 KB at most |
| Scene chunk, Three.js included |         — | 135,521 B |        180 KB |

Chrome with a GPU, 390×844 at 3x, CPU slowed 4 times: 118 to 120 fps in every
movement, worst frame 16.9 ms, no long task after the scene has started, no
frames in three seconds at rest, in a hidden tab or off screen. The engine
asks for a context that is not slow (`failIfMajorPerformanceCaveat`), so a
device that would draw in software normally keeps the drawing. Forced through
a software renderer, the same movements held 64 to 85 fps after one shader
compilation of 3.4 s, with the drawing on screen meanwhile. No real phone was
measured.

## Consequences

- The service worker keeps the scene chunk with the rest of the build, so
  the scene works offline. The price is 135 KB downloaded in the background
  on the first visit, and again when Three.js is updated.
- A new body, for goals say, is a new `kind` in `layout.ts`. It gets its
  drawing and its scene at once. A scene that is not a body on a shaft would
  need its own engine and a new decision.
- Two stages on one screen are not possible, on purpose.
- Someone who asked to save data keeps the drawing, but the service worker
  still downloads the chunk with the build. Leaving it out of the precache
  would cost everyone the scene offline.
- Three.js has no stable API between minor versions. An update is checked
  with `apps/web/e2e/shaft-scene.spec.ts` and by eye in both themes.

## Considered options

- **PixiJS.** Built around flat sprites and their batching. The body is a
  mesh in space with a camera, depth and instances, so what Pixi is good at
  would go unused.
- **Raw WebGL2 or a thin wrapper such as OGL.** The strongest alternative:
  the metal is lit by our own shaders, so Three.js gives only the meshes,
  instancing, camera, asynchronous shader compilation and rebuilding after a
  lost context. That is what we would write and keep ourselves. The chunk
  would be a fraction of the size, but it is lazy and 44 KB under its
  budget. If the budget tightens, only `engine/index.ts` changes: nothing
  outside it knows about Three.js. Neither option was built or measured.
- **CSS 3D or pre-rendered video.** CSS has no lighting. A video cannot
  show the person's own figures.
- **A context per stage.** Browsers keep a handful and drop the oldest
  without asking, and each one costs a shader compilation on a phone.
