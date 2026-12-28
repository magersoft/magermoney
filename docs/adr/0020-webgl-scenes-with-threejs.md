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

## Startup budget across features (TASK-171, 2026-12-28)

The scene's own allowance above stays in force. The app as a whole gets
**395,000 bytes** of startup JavaScript, measured with Node 24 zlib at gzip
level 9. Each JavaScript entry and its transitive static imports count once,
compressed separately as served. Splitting a static vendor file off the entry
cannot buy space. This measures the files the HTML starts with. Measure time
through the first usable screen separately, since it includes dynamic imports,
parsing, layout and API answers.

Every production build checks the final Rollup output in
`apps/web/entry-budget.ts`. An overrun fails CI and local builds. Vercel
prints a warning so an urgent deployment can proceed. The deployment
command sets `REQUIRE_COMMIT_SHA=1` even with system variables disabled.
Both modes print positive changes against `entry-modules.json`.
These are **rendered lengths before minification**
by package and app module. They locate growth. They cannot be added up to
estimate a gzip size. To inspect the current breakdown run
`ENTRY_REPORT=1 bun run build` in `apps/web`. Refresh the reference only after
reviewing what changed. The limit is independent of the reference.

### What had grown

The original acceptance comparison was 386,344 to 451,845 bytes on macOS.
The same two revisions rebuilt with identical local endpoints and separate
frozen lockfiles give the figures below. Apple gzip and Node zlib produce
different streams even at the same compression level.

- Supabase (the session before routing), Vue, Vue Query, Zod (parsing API
  answers and queued writes), decimal.js, the UI infrastructure and i18n
  were already large. The lockfile comparison does not account for the rise.
- The four forms reached the entry through two paths. The “+” mounted the
  balance sheet even when closed and imported transfers and recurring expenses.
  The notice of refused writes imported balance, transfer and inflow to repair
  them. Even the lazy import in the inflow segment could not remove this second
  path. Those forms brought fields, comboboxes, positioning, date controls,
  checks and motion along with them.
- The notice still observes the queue synchronously. Its list and repair forms
  load together when there is a refusal. “+” opens the balance synchronously
  and starts the transfer and expense imports. Income loads on selection.
  The three lazy forms use the same closable fallback with a working switch.
  Fetching the entire sheet on mounting the account gave a smaller entry
  (359,123 bytes), but a tap before Home had its data then took 1,664 ms to
  open the form. Keeping the balance ready also keeps motion and field checks.
- The web app uses Supabase only for Auth (ADR 0004). Importing `AuthClient`
  from the same `@supabase/supabase-js` package lets Rollup omit Storage,
  Realtime, Functions and PostgREST. The previous factory created all four
  even at sign-in. Keep the same Auth URL, public key headers, PKCE flow,
  session storage, refresh policy, callback handling and custom fetch. The
  SDK now identifies itself as Auth in its client info header.
- Since 9e6a9d1 the shell gained LockScreen, UnlockMethods, PIN reset,
  the connection indicator and the first-run invitation. Session recovery
  and offline writes gained new checks. The account form acquired a round
  of old balances, the UI package acquired new fields and both dictionaries
  grew with these flows. The Three.js engine remains a dynamic import.
- Both languages can be needed before the first paint. The remembered language
  applies at sign-in and the restored profile can override it synchronously,
  including on account switches (TASK-094). Both dictionaries stay. Lock
  controls stay available before the PIN code arrives (ADR 0029). The device
  lock module itself, including cryptography, was already dynamic. Dates also
  serve Home and the offline queue.

The Dashboard route now takes the async component directly. This removes
a preliminary trip for the barrel while leaving the page itself lazy.
After Home starts its reads, it fetches the other three tab files into
the HTTP cache. The first import waits for the tap. WebKit remembers a
failed speculative import for the lifetime of the document. An HTTP
cache that requires revalidation can still make a request on the tap.

Rollup can merge shared chunks up to 4,000 bytes before minification.
Without grouping there were 154 precache entries, up from 114. At a 20,000
target the lock slipped back into the entry. The build before review had
74 entries. The PIN and passkey stay separate. The build fails if the
device-lock module reappears in startup JS. The small lock-status helper stays a separate
dependency of Settings, exercised by the lost-file tests of ADR 0029.

### After review, 2026-12-28

With local main through `a28b91d9`, the entry and static imports measured
390,656 bytes before the fixes (build ID `65e34b36`) and 391,683 bytes after
them (local build, 76 precache entries). After separating Savings and
handling WebKit’s MIME error, the local build measured 390,913 bytes
(362,378 for the entry and 28,535 for its static dependency, 77 precache
entries). This is the reference in `entry-modules.json`. The historical
comparisons in the following sections describe the implementation before
review, with speculative imports on Home.

The build lists the hashed tab and sheet URLs in inert HTML metadata.
After ten seconds a sheet offers the same reload as a screen (ADR 0029).
The original request can still finish. Reopening asks for a fresh URL so
a pending request or a failure without an error URL can be retried.
A failed dependency can still require a page reload. Before installation
we avoid importing the transfer and expense forms speculatively while
offline, since the transfer file is also needed to repair refused writes.
Reloading with a draft requires confirmation and offers a way back to it.

The build keeps the Plan and Savings barrels out of the entry. This lets
the router catch a missing file in an old tab before opening Plan, Goals,
Close month or a month’s result. Once the leave guard accepts the navigation,
the router can open the new page once (`pwa-update.spec.ts`). On WebKit
a rewrite to `index.html` with HTTP 200 reports a JavaScript MIME type
error, which we handle like a missing module.

On a first visit the HTTP cache warm-up made almost no difference for
Plan. In the second review, the median time from tap to Plan was 826 ms on
main (`a28b91d9`) and 828 ms after the first fixes (`d6bddb39`). Chromium
ran three times per build at 150 ms latency and 200 KB/s, with the tap
after four seconds. The browser revalidated `PlanPage` and requested its
four dependencies only on tap.

### Reproduce the comparison

Use a clean archive for each revision, the same local-only Vite environment,
Node 24.22.1 and `bun install --frozen-lockfile --ignore-scripts` at each root.
For the historical revisions, copy only `entry-budget.ts` and
`entry-modules.json` from TASK-171 into `apps/web`. In that directory use
the following temporary `measure.config.ts` with
`VERCEL_GIT_COMMIT_SHA=$(git rev-parse --short HEAD) bunx vite build --config measure.config.ts`
in a checkout, or set the SHA directly in an archive. This leaves the historical
build settings in place. The inspection hook reports without enforcing a new
limit on old code.

```ts
import config from './vite.config';
import { defineConfig, mergeConfig, type Plugin } from 'vite';
import { checkEntry } from './entry-budget';

const report: Plugin = {
  name: 'report',
  writeBundle(_, bundle) {
    const result = checkEntry(bundle, Infinity, {});
    console.log(result.summary);
    console.log(JSON.stringify(result.sizes));
  },
};
export default defineConfig(async (env) =>
  mergeConfig(typeof config === 'function' ? await config(env) : config, { plugins: [report] }),
);
```

| Revision         | Apple gzip -n -9 | Node gzip level 9 |
| ---------------- | ---------------: | ----------------: |
| 9e6a9d1          |          386,336 |           388,282 |
| 9ceba68b         |          451,816 |           453,939 |
| TASK-171 (local) |          384,630 |           386,869 |

The separate chunk containing WebGLRenderer measured 138,948 bytes on
9ceba68b and 138,998 bytes on TASK-171 with Node zlib at level 9. Both are
under the scene's 180 KB limit.

The last row includes both the entry script (356,123 bytes with Apple gzip)
and its static Vue dependency (28,507). Small changes in injected URLs,
public keys, build identifiers and the resulting hashes affect compression.
The historical production builds use the short revisions in the table.
The browser comparison uses the 9ceba68b build and TASK-171 with the
local build identifier.

Selected Rollup rendered lengths before review, in characters.

| Package or module      | 9e6a9d1 | 9ceba68b | TASK-171 |
| ---------------------- | ------: | -------: | -------: |
| @supabase/auth-js      |  406463 |   406463 |   406453 |
| motion-dom             |  267626 |   267618 |   267618 |
| zod                    |  243918 |   243918 |   243906 |
| ui                     |  153792 |   201643 |   179348 |
| reka-ui                |  161573 |   162692 |    71545 |
| @vue/runtime-core      |  155669 |   162421 |   162010 |
| locales                |   80568 |   137713 |   137725 |
| decimal.js             |  127682 |   127686 |   127686 |
| @supabase/storage-js   |  113437 |   113418 |        0 |
| @supabase/postgrest-js |  110867 |   110867 |        0 |
| tailwind-merge         |  102191 |   102191 |   102185 |
| @supabase/realtime-js  |   99247 |    99247 |        0 |
| app                    |   30633 |    75203 |    75298 |
| @tanstack/query-core   |   71413 |    71413 |    71413 |
| shared/api             |   49369 |    65476 |    64906 |
| motion-v               |   61850 |    61850 |    61850 |
| @supabase/phoenix      |   56053 |    56053 |        0 |
| modules/accounts       |   23230 |    53007 |    53548 |
| modules/income         |   33553 |    46637 |    13112 |
| @supabase/supabase-js  |   38303 |    38303 |        0 |
| shared/privacy         |   12462 |    34947 |    34937 |
| shared/layout          |   22959 |    34659 |    34654 |
| modules/transfers      |   22075 |    27808 |     5811 |
| @floating-ui/dom       |   26132 |    26132 |        0 |
| modules/unsaved        |   18817 |    22274 |    12312 |
| modules/expenses       |   18923 |    17874 |     1985 |
| shared/forms           |       0 |    16906 |    13492 |
| @supabase/functions-js |   16658 |    16658 |        0 |
| modules/auth           |    4808 |    16427 |    16581 |
| modules/profile        |    5715 |     8038 |     8038 |
| shared/money           |    1649 |     6757 |     2832 |
| modules/onboarding     |       0 |     6369 |     6513 |
| modules/rates          |    3959 |     5594 |     7752 |
| modules/currencies     |    5186 |     5345 |     2851 |
| modules/plan           |    3098 |     5084 |     6122 |
| shared/query           |       0 |     4537 |     4537 |
| shared/dates           |    1980 |     2847 |     4427 |
| shared/cache           |     812 |      891 |      891 |
| shared/theme           |     864 |      864 |      864 |
| modules/savings        |       0 |        0 |      483 |
| modules/dashboard      |       0 |        0 |      146 |
| modules/budgets        |       0 |        0 |     1671 |
| modules/assets         |       0 |        0 |     2689 |

### First use

Chromium headless, local production builds on the same origin, 390 × 844,
no HTTP or query cache, a fresh context with the same signed-in synthetic
demo profile for each navigation. A local HTTP server serves each asset with
gzip level 9. To isolate the cold page, service workers are blocked for this
comparison. Use CDP `Emulation.setCPUThrottlingRate` (4) and
`Network.emulateNetworkConditions` (150 ms latency, 200,000 B/s down,
93,750 B/s up). Use five consecutive blocks of before, after, after,
before. Compare adjacent pairs. Sample total host CPU once per second
(`ps -Ao pcpu`). Exclude both runs of a pair if their CPU medians differ
by more than 200 percentage points, fixed before the runs. Compare median
within-pair changes. The median absolute deviation (MAD) describes the
scatter in those changes.

Times in milliseconds on the page clock, sampled on animation frames.
“+ ready” is the first enabled, visible `quick-add` passing a hit test.
“Total” is the first visible `capital-total` containing digits. Once both
are present, click “+”. “Form” is the time from navigation to the first
visible `balance-form`, “Tap” the interval from the click. Close it and open
Accounts, Plan, Goals and Home in sequence, waiting half a second between
visits. The last four columns measure click to a different h1 in the DOM.
These are UI milestones on an emulated phone. They do not measure the
hardware display or the keyboard on a physical phone.

| Build    | + ready | Total | Form | Tap | Accounts | Plan | Goals | Home |
| -------- | ------: | ----: | ---: | --: | -------: | ---: | ----: | ---: |
| 1 before |    3553 |  5022 | 5211 | 115 |      597 |  475 |   479 |   83 |
| 1 after  |    2732 |  4127 | 4316 | 122 |       70 |   46 |    24 |   87 |
| 2 before |    3460 |  4945 | 5123 | 114 |      595 |  466 |   473 |   96 |
| 2 after  |    2725 |  4104 | 4278 | 111 |       71 |   46 |    38 |   89 |
| 3 before |    3449 |  4921 | 5077 |  95 |      582 |  465 |   478 |   79 |
| 3 after  |    2760 |  4126 | 4289 | 101 |       83 |   55 |    21 |   86 |
| 4 before |    3480 |  4960 | 5132 | 110 |      589 |  475 |   488 |  108 |
| 4 after  |    2757 |  4130 | 4330 | 117 |       82 |   52 |    26 |   87 |
| 5 before |    3486 |  4961 | 5139 | 115 |      588 |  463 |   486 |   89 |
| 5 after  |    2745 |  4126 | 4298 | 108 |       82 |   57 |    31 |   92 |
| 6 before |    3469 |  4927 | 5085 |  97 |      585 |  466 |   484 |   84 |
| 6 after  |    2756 |  4145 | 4323 | 111 |       73 |   53 |    32 |   84 |
| 7 before |    3509 |  4977 | 5153 | 108 |      591 |  473 |   488 |   83 |
| 7 after  |    2785 |  4174 | 4362 | 112 |       85 |   52 |    33 |   93 |
| 8 before |    3459 |  4939 | 5127 | 125 |      593 |  463 |   479 |   86 |
| 8 after  |    2736 |  4100 | 4281 | 111 |       78 |   50 |    29 |   93 |
| 9 before |    3462 |  4932 | 5114 | 122 |      592 |  479 |   470 |  102 |
| 9 after  |    2767 |  4132 | 4329 | 128 |       77 |   52 |    23 |   90 |

Of ten pairs, exclude pair 8 (245.9 percentage points). The table numbers
the nine retained pairs consecutively. Their median differences in column
order are −723, −830, −802, +6, −512, −420, −455 and +3 ms. MADs are
12, 27, 39, 2, 6, 7, 3 and 4 ms. Allow for a small tap cost (6 ms, under
one 60 Hz frame). No sheet fallback was visible. None of the three tab
switches showed route loading on the new build. All three did on the old
build. This test opens the tabs after the balance sheet.

### Network cost through the total

Count the HTML response and same-origin Resource Timing entries completed
by the first frame with the total. Count compressed bodies without headers.
The static server also counts whole responses requested by the time the
test observes that frame, including requests still in flight. These numbers
cover fonts and CSS as well as JS. The API is a different origin, with
13 completed resources in both cases (median). Exclude its bodies from the
byte comparison. Time below is bytes divided by 200,000 B/s, ignoring
latency, headers, request overlap, execution and painting.

| Median per navigation             | Old requests | New requests | Old bytes | New bytes | Old ms | New ms |
| --------------------------------- | -----------: | -----------: | --------: | --------: | -----: | -----: |
| Entry JS                          |            1 |            2 |    453939 |    386869 |   2270 |   1934 |
| Completed JS                      |           38 |           25 |    499226 |    463224 |   2496 |   2316 |
| All completed files               |           44 |           30 |    583522 |    547359 |   2918 |   2737 |
| All requests started, full bodies |           45 |           37 |    618337 |    608056 |   3092 |   3040 |

The new entry and its static dependency start together. The entry finishes
around 2,445 ms instead of 2,769. The Dashboard page request now starts at
2,671 ms instead of 3,387. It finishes at 3,045 ms instead of 3,698. Once
the page starts its reads, the tab imports can overlap them. The last row
varies with scheduling, from 605,664 to 642,871 bytes after the change,
including a possible 34,815-byte flags request. A single run may request
more bytes overall even when less has arrived by the total.

As an additional check, click “+” as soon as the button passes the hit test,
before the total arrives. Four more before/after/after/before blocks yielded
seven accepted pairs (first pair excluded at 357.8 percentage points).
Median navigation-to-form time went from 3,630 to 2,914 ms, with a paired
difference of −729 ms (MAD 30). Tap-to-form went from 109 to 119 ms,
a paired difference of +11 ms (MAD 5). No fallback appeared. A separate
signed-out cold visit to the email field requested nine static files in
each version, 543,634 and 476,525 bytes respectively. These last byte
counts include the full bodies of requests in flight.

`e2e/startup-chunks.spec.ts` compares the installed worker's cache on
sign-in with the JavaScript actually built, then visits the four quick
forms and main tabs offline. Removing the Accounts screen from the worker
manifest locally fails that comparison before any account is opened.
ADR 0029's interrupted-start tests and ADR 0021's two-release upgrade tests
remain independent checks of recovery and of the offline queue.

### Room made on 2026-12-28 (TASK-172)

Two things left the entry, with no more requests for Home: 392,717 and then
390,002 bytes, from 394,223. Home and all it imports went from 431,631 to
429,649 bytes over the same 16 files.

- What the list of unsaved writes says of each write (`use-unsaved-rows.ts`,
  `describe-unsaved.ts`) comes with that list. The notice on every screen only
  counts them.
- `packages/domain` is marked `sideEffects: false`: nothing in it runs on import.
  Rollup may then put the results of a month beside the screens that show them. Keep it
  true: a module there that does something when it is imported may be left out of a build.

What weighs a refused edit (`edit-conflict.ts`) is fetched with the first refusal, like the
question itself (ADR 0031). The same mark on `packages/contracts` was tried and left out: it
gave the entry 2,500 bytes more and cost Home seven more files.

Measure with `VITE_SUPABASE_URL` and `VITE_SUPABASE_ANON_KEY` set to anything. Without them
Rollup drops the sign-in and shows about 25,000 bytes less than there are.
