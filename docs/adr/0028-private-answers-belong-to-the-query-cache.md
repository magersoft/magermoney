# 0028 — Only the claimed query cache supplies private offline answers

Status: proposed · 2026-12-27 · TASK-115

## Context

The old worker used NetworkFirst for the entire API origin. After a timeout
or network failure, the same URL could yield another person's answer. Even
successful deletion on an account change (ADR 0011) could happen before the
last response put the private data back.

## Decision

- Workbox precaches the public shell and handles navigation. The API client
  uses `cache: 'no-store'` for the HTTP cache. The only offline answers come
  from TanStack after the account claim (ADRs 0011 and 0017). Release and
  age limits still apply (ADRs 0009 and 0013).
- A failed background refresh leaves an answer on screen. Save that answer
  for the next start too. Strip the failed refresh's error and mark the
  answer stale. A failed initial read supplies no data. With nothing saved,
  the screen offers retry and distinguishes network failure from a server
  error (TASK-131).
- A tab merges answers by query hash inside the IndexedDB transaction
  (supersedes the answer replacement rule of ADR 0016). Only answers for
  the same owner and release within the snapshot age limit can join it.
  Compare each local answer with the version this tab restored or last
  committed. A change to the local update counter, a new key or a removal
  takes precedence. Otherwise keep the disk version, including a deletion.
  A new invalidation alone marks the disk answer stale without replacing it.
  Wall clocks never decide which edit wins.
  Drop disk-only answers older than a week. When a write patches or
  invalidates a list, discard unseen variants of that query family too.
  Deleting a transfer in one tab can therefore make a filter opened only
  in a second, now closed tab unavailable offline even for an unrelated account.
  The queue retains its own merge rules.
- The first answer for a new key starts a 50 ms batch. This lets a screen
  survive a quick full navigation without a separate full write for each
  answer on Home. Repeated reads keep the one-second interval. Flush a new
  invalidation immediately so a navigation after a write cannot mistake the
  previous answer for fresh data. Queue changes and page exit still trigger
  an immediate flush (ADR 0013). Closing before a transaction commits can
  still lose the newest answers.
- Before a GET on a controlled page the client asks **its controller** over
  a MessageChannel whether it handles only the shell. The new worker imports
  `shell-only.js` to answer. Concurrent reads share the check. A missing
  acknowledgement after 1.5 seconds, a wrong reply or a controller change
  during token lookup fails the read. The usual retry can check again.
  The previous rule intercepted GET only. Writes still follow the existing
  session and queue rules, including the final token check (ADR 0014).
- Try to delete the legacy `api` bucket at startup, at sign-out and when
  ownership changes. Neither mounting nor replay waits for this cleanup.
  A late response can recreate the bucket. A future start retries deletion.

## Alternatives and consequences

Changing cache keys would still leave private data in shared storage.
Forcing activation would bypass the open-window agreement (ADR 0021).
The new page can therefore have saved data only, or show the offline state,
even online while an old worker controls it. Accepting the update or closing
all controlled windows lets the new worker take over. An already running
old document keeps its original code until replaced. A storage failure can
leave old bytes on the device. This policy protects reads by the new app
and makes no guarantee of physical erasure.

A GET started in another tab before a DELETE and delivered afterwards
can still bring the deleted row back offline until a successful refresh.

## Local verification

Use the local Playwright environment with distinct loopback ports. From
`apps/web`, build the first release from the revision before TASK-115
(`163ad7b`) into `.turbo/task-106/live` and the current release into `dist`.
Use different `VERCEL_GIT_COMMIT_SHA` values and identical local endpoints.
Playwright starts the preview and API itself.

```sh
bun run test:e2e --workers=1
E2E_PWA_UPDATE=1 E2E_LEGACY_API_CACHE=1 bun run test:e2e --workers=1 pwa-update
```

The migration case evicts just the old precached HTML so the new page runs
under the installed worker. Deletion throws. An offline control fetch still
gets the old answer while the page refuses it. A subsequent launch verifies
cleanup and normal reads. The regular suite delivers a real delayed response
after a change of account and starts a fresh page offline.
