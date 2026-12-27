# 0009 — Parked writes cross an app update; cached answers do not

Status: accepted · 2026-12-03 · TASK-067

## Context

The query cache is persisted to IndexedDB with the app version as its buster
(`apps/web/src/app/query.ts`). On a version change TanStack discards the whole
persisted client, and the writes parked offline (ADR 0007, 0008) and the
pending-id map are in it. A balance recorded on the metro, followed by an
update before the network came back, was gone without a trace.

The two halves of the cache are not alike. A cached answer can be fetched
again and may not fit the next release's code. A parked write is the only copy
of what the person did. And a write parked by one release is sent by the next:
the code that replays it is not the code that parked it.

## Decision

- **The persister splits them** (`acrossReleases`, `shared/api/across-releases.ts`).
  Reading a cache stored under another version, it keeps the parked writes and
  the queries under `['offline']` (the pending-id map) and drops every other
  answer. Within one release the cache comes back whole. The age limit
  (`PERSIST_MAX_AGE`) applies as before.
- **A carried write loses its snapshot.** The mutation's `context` is a copy of
  the dropped answers, taken by its optimistic patch. A write the server refuses
  after the update leaves the screen to its refetch instead of rolling back
  onto the previous release's data.
- **Key, queue and variables are a stored format.** `test/fixtures/parked-writes.json`
  holds a sample of every write as a release parked it and the request it must
  become; `test/parked-writes.test.ts` holds this release to all of them, and to
  a sample for every key `registerOfflineWrites` registers. Samples are only
  added: a changed shape means a new sample, and the old ones must still pass.
- **A write the release has no code for is refused** (decided by the owner on
  2026-12-03). It fails with `UnreplayableWriteError` — not a network failure,
  so never retried — the queue behind it goes on, and only its key is logged.
  It takes the path of a write the server refused, so the notice for refused
  writes (TASK-072) covers it too.

## Considered options

- **Keep an unreplayable write in IndexedDB** until a release learns it again:
  nothing is lost, but nobody sees it, and when it does go out the journal has
  moved on without it — it would land out of order, possibly over newer data.
- **Only the contract test**, with TanStack's own behaviour on the device: the
  write fails with `No mutationFn found` and vanishes without a word.
- **A separate persisted store for the queue**: the same split, but two copies
  to keep consistent and to clear at sign-out, for what one filter on restore does.

## Consequences

- An update no longer costs a parked write. Until the network is back the
  screens are empty: the answers that showed the write optimistically are gone.
- Renaming a write's key, moving it to another queue or reshaping its
  variables fails CI until the old samples are still sent correctly.
- The owner chose the deployed commit SHA as the buster (TASK-077, 2026-12-26).
  Vite sets `__APP_VERSION__` from `VERCEL_GIT_COMMIT_SHA`. A new commit
  forces a refetch even when the query shapes are unchanged. Redeploying
  the same commit keeps the same version.
