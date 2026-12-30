# 0029 — A start has one limit, and the page itself keeps it

Status: accepted · 2026-12-28 · TASK-154

## Context

The app was mounted once every step of a start had answered: its files, the
device's storage, the session, the first route. An answer that never comes left
a blank page with nothing to press. `RouteError` and the reload of ADR 0021
answer a refusal, not silence, and an `import()` asked for again waits for the
same lost answer. The storage does have a watchdog (ADR 0021), but each of its
steps restarts it, so several slow steps could keep the page blank for much
longer than any one of them.

## Decision

- **Ten seconds from the opening of the app to something a person can read and
  press**, however many steps hang and in whatever order. The steps keep their
  own limits, and none of them has to know of the others.
- **The clock and the message live in `index.html`**, in both languages, so they
  need no file of the app. The words wait in `<template>`s and join the document
  only when they are needed. The message says that the start takes longer than usual, not that
  it failed. Nothing is interrupted and the page never reloads itself: when the
  answer comes the app opens in place of the message.
- **The app takes the message away when it has something to show**: the storage
  error, a closed screen whose lock is known, or a screen at a matched route.
  Mounting alone is not enough.
- **After that the waiting part speaks for itself.** `routeComponent` and the
  lock screen turn to words and a reload button through `useLate`. Until the
  first screen or the code of the PIN has settled they follow the clock of the
  start, and later each wait has the ten seconds to itself. The lock screen says
  nothing of the account, as before (ADR 0024).
- **Styles hold nothing back.** A stylesheet on its way keeps a page from being
  drawn, and WebKit runs the app meanwhile. The build marks it `media="print"`,
  the page switches it on when it is here, and `main.ts` waits for it before
  mounting. A refused stylesheet is not waited for, as before.
- **A page that slept has not been waiting.** The clock looks every half a second
  and counts at most three seconds for one look.
- **After the first screen every wait is its own.** That screen may wait for
  nothing, as sign-in and Settings do, so the app itself ends the opening once
  it is on the page and no part of it is on its way (`settleOpening`, `opens`).
- **A refused first script is told of at once**, in other words: waiting for it
  is no use.
- **The button is a new page that can be had.** `reloadApp` lives in
  `index.html`, and every Reload button of the app uses it (`useReload`):
  - What this page did not receive is fetched past the cache first. WebKit keeps
    a module that came refused, cut off or empty, and does not ask for it again
    after a plain reload.
  - Where no worker holds the page, the server has to answer for it first.
    Otherwise the page stays and says that the server does not answer: the
    browser's own error is a dead end in an installed app. Under a worker the
    page is on the device.
  - Each of these has five seconds. When they pass with no answer for the page,
    `window.stop()` frees the connections that silent files hold, and it is asked
    for once more. Not earlier: a write of the queue may be on its way.
  - One press is one new page at most, and none if the screen has come meanwhile.
    It loses nothing: no form is mounted during a start, and the queue is in
    IndexedDB.

## Before the document arrives (TASK-203)

The clock in the page cannot help if the worker fails to serve the page
itself. On cold starts of WebKit on Linux, two rejected
`CacheStorage.match` calls prevented the old worker from serving the page.
A rejection escapes Workbox's usual network fallback for a missing entry.
With the new worker, a second read recovered all five observed failures
of `Cache.match`. What triggered those failures inside WebKit is unknown.

The active worker opens the named precache for the requested file, using
the current manifest's revision. If the read fails, misses or takes more
than 1.5 s, it tries once more after 50 ms. When both reads fail or another
1.5 s passes, the worker gives the network 5 s. Both reads stay in the race
even if the network fails. The first complete, usable response wins.

After a release the server may return the new `index.html` with HTTP 200
for an old script or stylesheet. The worker accepts a network response
for these files only with a JavaScript or CSS media type respectively.
It fetches them with `cache: 'no-store'` so the browser's HTTP cache
cannot keep the rewrite while the worker waits for the installed copy.

Each file has one **9 s limit** from the start of the first read. This
allows the full 8.05 s for the staggered attempts and leaves a second
of the ten for the browser to show the answer. If every path fails sooner,
the worker answers at once. The limit starts afresh for each file.
Once the document arrives, its own clock runs across all remaining steps.

Reading includes the whole body. WebKit reports a stream error in the
same words as a rejected lookup. Once the worker hands the stream to
the browser, it cannot recover. The worker keeps the original response
headers except for the encoding and length of the compressed body.
For navigation the file is always the public `/index.html`. For scripts
and styles the same rule applies only to files in the manifest. A late
read cannot write anything. Neither network nor recovery responses are
added to the precache (ADRs 0021 and 0028).

If even the document is unavailable, the worker returns a self-contained
503 page with a link back to the same address. It uses the browser language
because the app has not started. A missing script never receives this HTML.
Once the document arrives its own clock and recovery controls still apply.

## Why ten seconds

Chromium, a production build, time to the first heading. Measured on 2026-12-28
with the browser's own throttling, three starts each, the slowest shown.

| Start                                        | Time   |
| -------------------------------------------- | ------ |
| CPU ×20, first visit                         | 3.2 s  |
| CPU ×20, storage 1.5 s late at every opening | 4.2 s  |
| 1.6 Mbps, CPU ×4, first visit                | 4.4 s  |
| 750 kbps, CPU ×4, first visit                | 8.7 s  |
| 400 kbps, CPU ×6, first visit                | 14.7 s |

One hung step of the storage gives its own words by 6 s, and they are more exact
than the general ones. Only the slowest connection goes past the limit, on a first
visit. The message is true there, and the app still opens by itself.

## Considered options

- One deadline for the storage, the session and the files inside `main.ts`: it
  cannot speak when `main.ts` itself is what did not come.
- A separate small script: one more file that can be lost.
- Asking for a lost file again under another address: it helps `import()` but not
  the first script or the styles, and two copies of a module are two modules.

## Consequences

- The first load is about 2.5 KB larger, compressed, out of 470 KB.
- The page has one inline script and one inline style, without handlers or
  `style` attributes. A `script-src` policy needs the hash of the script and
  nothing more: `silent-start.spec.ts` runs under one.
- In Chromium a second window waits up to 20 s for a file that another window has
  asked for and not received: the browser's cache lets one request at a time
  through. The message comes first and advises closing the other windows.
- A module asked for by a tap in an app already open can still be lost before
  its screen has anything to show. This is about a start only.
