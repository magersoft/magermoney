# 0020 — One WebGL scene per screen, drawn with Three.js over a flat drawing

Status: accepted · 2026-12-27

## Context

The owner wants the app to be noticeably more alive and named Three.js,
PixiJS and WebGL. The app is a PWA that is opened for a few seconds, many
times a day, often on a phone and sometimes with no connection. What it is
opened for is a number. A picture may not make that number later, less
certain or harder to read.

The direction chosen («Рельеф», `docs/design/direction.md`) draws money as a
relief: a column for each month, side by side, lit from the upper left. Height
is money on one linear scale from zero. Ten years in a dozen currencies are
about 1,500 boxes, drawn as instances of one mesh with two shaders of our own
and no textures.

The first version drew money as a turned shaft. An independent review found
that one length meant a share, the capital or a month depending on the
screen, and that small changes were enlarged to be seen. The engine, the
springs, the light and the fallback below were kept; the body was replaced.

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
  `apps/web/src/shared/relief/engine/`. That folder is reached only through
  the dynamic import in `shared/relief/loan.ts`.
  `apps/web/test/relief-boundary.test.ts` fails if anything else imports it.
- **One engine for the whole app.** It is made once and lent to one stage at
  a time; its canvas moves from screen to screen. A second stage takes it
  and the first one goes back to its drawing.
- **The flat drawing is the picture, the scene is an upgrade.** Both are
  made from the numbers `shared/relief/layout.ts` returns, so they cannot
  disagree about a height or a place. The drawing is an SVG and is there with
  the first paint. No WebGL, a chunk that did not arrive, data saving or a
  lost context all mean the same thing: the drawing stays, or comes back.
- **Geometry keeps the one rule.** `layout.ts` has no way to enlarge a small
  amount: `perUnit` is one number for the whole body. Currencies too thin to
  see are folded into one layer, so the column stays as high as the money.
- **Frames only while something moves.** Springs drive the scene; when the
  last one rests, no frame is asked for. A stage that is off screen or in a
  hidden tab is put to sleep. Reduced motion draws one still frame.
- **Nothing in the canvas is text.** The canvas is `aria-hidden`; amounts, the
  ends of the scale and the years are in the DOM. Reading a month is a range
  input laid over the picture, not the canvas.
- **Floats are allowed here and stop here** (ADR 0001). The only numbers that
  come back as text are the round ends of a scale, which are nobody's money.
- **Hiding amounts is a property of the stage.** `masked` replaces the body
  with one whose months are all alike before the next frame, so nothing old
  is seen fading out.
- **Listeners go with the stage.** They are added with `useEventListener`, not
  `@event`, because a screen can be held in memory past its visit.

## Measurements

Production build, gzip -9, against `main` at 9e6a9d1:

|                                |    Before |     After |        Budget |
| ------------------------------ | --------: | --------: | ------------: |
| Entry chunk                    | 388,287 B | 391,327 B | +5 KB at most |
| Scene chunk, Three.js included |         — | 135,485 B |        180 KB |

Chrome with a GPU, 390×844 at 3x, CPU slowed 4 times, 119 months in 12
currencies: 117 to 120 fps in every movement, worst frame 17.2 ms, no long
task after the scene has started, no layout shift, no frames in 2.5 seconds at
rest, in a hidden tab or off screen. The first look lasts 1.6 s. Twenty trips
from Home to an account and back add 360 listeners, exactly as on `main`, and
the same memory with WebGL as without it. No real phone was measured.

The side light added on 2026-12-27 left the entry chunk as it was and brought
the scene chunk to 137.9 KB: one more draw call for the air behind the body,
and the shade worked out from the heights on the CPU, one pass over the months
a frame. At the same setting: 115 to 120 fps, worst frame 26.3 ms, no long
task, no frames at rest. The first look now draws for 2.0 s.

After the critique of the same day the shade is no longer painted in the air,
its depth is worked out per colour, and the light comes up when a person
returns to a screen. The scene chunk is 138.9 KB, the entry chunk did not
change. At the same setting: 114 to 120 fps, worst frame 25.6 ms, no long
task. A month left by the finger cools for about a second, then no frames.

The engine asks for a context that is not slow
(`failIfMajorPerformanceCaveat`), so a device that would draw in software
normally keeps the drawing. One whose driver refuses the shaders keeps it too:
the engine draws once before it is lent.

## Consequences

- The service worker keeps the scene chunk with the rest of the build, so
  the scene works offline. The price is 135 KB downloaded in the background
  on the first visit, and again when Three.js is updated.
- A new picture of months, for goals say, is a new `ReliefBody` and nothing
  else. A picture that is not months on a scale would need its own engine and
  a new decision.
- Two stages on one screen are not possible, on purpose.
- Someone who asked to save data keeps the drawing, but the service worker
  still downloads the chunk with the build. Leaving it out of the precache
  would cost everyone the scene offline.
- Three.js has no stable API between minor versions. An update is checked
  with `apps/web/e2e/relief-scene.spec.ts` and by eye in both themes.

## Considered options

- **PixiJS.** Built around flat sprites and their batching. The body is a
  mesh in space with depth and instances, so what Pixi is good at would go
  unused.
- **Raw WebGL2 or a thin wrapper such as OGL.** The strongest alternative:
  the stone is lit by our own shaders, so Three.js gives only the mesh,
  instancing, camera, asynchronous shader compilation and rebuilding after a
  lost context. That is what we would write and keep ourselves. The chunk
  would be a fraction of the size, but it is lazy and 44 KB under its
  budget. If the budget tightens, only `engine/index.ts` changes: nothing
  outside it knows about Three.js. Neither option was built or measured.
- **The flat drawing alone.** It already answers every question the scene
  does. The scene is there because the owner asked for a livelier app, and it
  can be removed without losing information.
- **CSS 3D or pre-rendered video.** CSS has no lighting. A video cannot
  show the person's own figures.
- **A context per stage.** Browsers keep a handful and drop the oldest
  without asking, and each one costs a shader compilation on a phone.
