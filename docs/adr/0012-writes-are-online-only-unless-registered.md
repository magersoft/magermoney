# 0012 — A write is sent online or not at all, unless it is registered for the offline queue

Status: accepted · 2026-12-03 · TASK-076

## Context

The client's defaults paused every mutation that failed with no connection
(`networkMode: 'offlineFirst'`), and the persister writes every paused mutation
to IndexedDB. Only eleven writes register their code under a key (ADR 0007–0009).
The other twenty or so — goals, expenses, budgets, income sources, assets and
valuations, creating, archiving and deleting an account, manual rates, rate
refresh, connecting a currency — keep their code in the screen that made them.
While paused, the form that made one waited without a word. After a restart
the write came back with nothing to send it, failed as unreplayable, and, with
no `ownerId` in its variables, was dropped as somebody else's (ADR 0010).

## Decision

Decided by the owner on 2026-12-03:

- **Online-only by default.** The client's mutation defaults are
  `networkMode: 'always'` with `retryWhileOnline`: a lost request is retried
  while there is a connection, and with none the write fails at once. A 401
  fails it at once too: only queue writes wait for a session (ADR 0011). It
  is never paused, so it is never stored on the device.
- **Parking is opt-in.** Each registration in the offline queue spreads
  `PARKED_OFFLINE` (`offlineFirst` and `retryLostRequest`,
  `shared/api/offline-write.ts`). A write joins the queue only together with a
  registration, a sample in `parked-writes.json` and an `ownerId`. A test parks
  every sample with no connection, so a registration that loses the policy
  fails CI.
- **The form says what happened.** `errorKeyFor` turns a request that never
  left the device into `offline.notSaved`. The form stays open on what was
  typed, and the Idempotency-Key is kept for the next tap (ADR 0007).
- **Parked writes say so too.** Editing an account (its form, the pin, linking
  it to a goal) resolves `'parked'` like a balance does, and the screen shows
  `offline.saved`.
- A valuation is not queued: decided by the owner on the same day.

## Considered options

- **Queue edits and deletes** of plans, goals and assets as well, with
  optimistic patches, samples and kinds in the unsaved list: about fifteen more
  stored formats, for writes made at a desk. Left for a later task if needed.
- **Queue everything, creates included**: pending ids for goals, accounts,
  assets and sources, and screens for objects the server has not made yet.
- **Keep `offlineFirst` and mark each unregistered write online-only**: the
  same behaviour today, but every new mutation would be lost by default until
  someone remembered the flag.

## Consequences

- No write can be paused without a key to restore it by, so a restart loses
  nothing silently.
- With no connection, plan screens refuse to save and say so; journal writes
  and account edits still park.
- A pull-to-refresh with no connection ends at once with "Could not fetch the
  rates" instead of spinning until the network is back.
- A registered write now carries its own retry, so a client's `retry` default
  no longer reaches it (tests that turn retries off see it retry once).
- "Nothing was saved" is said only of a write that never left the device
  (`NotSentError`): it was made with no connection, and no earlier try of it
  went unanswered. A request that went out and got no answer may have been
  saved, and since TASK-152 the form says that instead (`isUnanswered`).
  Trying again is safe: a create goes out under the same key and gets its first
  answer, an edit writes the same values again, and a delete that finds nothing
  counts as done.
- `isNetworkFailure` matches any `TypeError`, so a client bug that throws one
  also reads as a write that got no answer.
- `SessionMutationCache` (ADR 0011) held any write that started while nobody
  was signed in, registered or not. Since ADR 0015 it holds only queue writes,
  and the screen goes to sign-in.
