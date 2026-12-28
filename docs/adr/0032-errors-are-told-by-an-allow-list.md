# 0032 — Errors are told by an allow-list

Status: accepted · 2026-12-28 · TASK-149

## Context

An error on a phone or in the API was known only to whoever met it. The owner
chose Sentry (Frankfurt) to collect them. A report about a finance app must not
become a copy of it: Postgres and zod quote what was typed, an address holds the
id of a record, and the ready-made SDK gathers addresses, the console, clicks and
the person by itself.

## Decision

- **A report is built from a list of what it may hold**, in
  `packages/error-report`: the app, the commit, the environment, the kind of the
  error, a code of the API, the file and position of each frame, the pattern of
  the route, the engine of the browser with its main version, and the time. What
  is not on the list is left out, however harmless it looks. The text of an error
  is sent only when it is one of the constants in `known.ts`. Tests of both apps
  keep the lists of names and texts whole.
- **Of the SDK only the envelope and the transport are used** (`@sentry/core`, an
  exact version). No client and no integrations, so nothing is there to gather
  more: no tracing, logs, replay, metrics or surveys.
- **The address of the connection.** `infer_ip: 'never'` keeps the service from
  storing it. It would still look up a city and a provider by it, also with the
  storing of addresses turned off, unless the report names them. So ours names
  constants in their place.
- **Told is what nobody expected**: exceptions, answers 5xx, failures of the
  device's storage, a damaged queue, a file lost again after the page was loaded
  again. Not told is what the app says to the person anyway: no connection, a
  refusal, a cancelled request, and the errors of browser extensions.
- **Nothing waits for the service, and nothing is kept for it.** One try, no
  queue. Without a connection a report is dropped. A failure met behind the shut
  lock names no route and no file but those of the lock screen.
- **The same failure is told once**: a day on a device, an hour in an instance of
  the API, and at most 20 and 30 different ones. `localStorage` holds hashes with
  their times.
- **In the web the entry only remembers**, ten errors at most, in memory. The rest
  loads two seconds after the mount in a file of its own, under a neutral name:
  content blockers know the usual ones, and one file the worker cannot fetch
  leaves a release uninstalled (ADR 0021).
- **In the API the answer goes out first**, and `waitUntil` keeps the function
  alive until the report has gone, three seconds at most.
- **Without `VITE_SENTRY_DSN` and `SENTRY_DSN` there is nothing of this.** The web
  build then has no file for it at all.
- **No source maps are uploaded**, so there is no token. `bun run where` builds
  the commit of a report again and reads the place from the maps made there. The
  hash in a file's name proves that it is the same build.

## What stays outside of it

- The service sees the address of the connection and the `User-Agent` and
  `Accept-Language` headers of the browser: no code of a page can hold them back.
  They are not in the report.
- An API that does not start and a function that is killed report nothing
  themselves. The web tells of the answer 5xx.
- The worker does not report, and neither does a page whose first script did not
  come: `index.html` speaks to the person there (ADR 0029).
- A content blocker may refuse the service. The app does not notice.
- Safari does not say which file it could not load. The report then has the
  pattern of the route alone.
- What failed in the first two seconds inside a query names no route.

## When you add an error

A new class of error, or a new text given to `caught`, goes into `known.ts`; the
test says so. Never pass on a text with a value in it: name the case instead.
