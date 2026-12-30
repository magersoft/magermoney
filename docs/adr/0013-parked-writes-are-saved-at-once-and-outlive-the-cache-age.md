# 0013 — Parked writes are saved at once and outlive the cache's age limit

Status: accepted · 2026-12-03 · TASK-078

## Context

The query cache is persisted to IndexedDB by TanStack's async persister
(`apps/web/src/app/query.ts`). Two of its defaults lost writes parked offline
(ADR 0007–0011):

- **The throttle.** The persister saves at most once a second. A change made
  within a second of the last save waits for the end of that second, and a tab
  closed meanwhile loses it: a write parked a moment before the close, an entry
  removed from the unsaved list (it came back after a reload).
- **The age limit.** A cache older than `maxAge` (`PERSIST_MAX_AGE`, a week) is
  removed whole on restore, writes included, without a word. The age is the
  time since the last save, not the age of each write. So a write can also be
  older than the week, if the app was opened offline now and then.

The server remembers an Idempotency-Key for at least 30 days (ADR 0007). A
create sent after that may already be in the journal with only its first
answer lost, and a repeat would write a second row.

## Decision

- **What cannot be fetched again is saved at once** (`savePromptly`,
  `shared/api/prompt-saves.ts`). A save that changes the paused writes or
  anything under `['offline']` (the unsaved list, the pending ids, the owner)
  is written immediately. A save that only changes cached answers still waits
  out the second. Saves are written one at a time, in order, always the latest,
  so an older one never lands on a newer one. Whatever still waits is written
  on `pagehide` and `visibilitychange`, the last events a phone reliably gives
  a page. Removing the cache (sign-out) cancels a waiting save. The inner
  persister writes every save it is given (`throttleTime: 0`).
- **The age limit drops answers, not writes** (`acrossReleases`). A cache
  older than `PERSIST_MAX_AGE` is restored the way one from another release is
  (ADR 0009): the answers go, the writes and everything under `['offline']`
  stay, and the writes lose their optimistic snapshot. TanStack's own `maxAge`
  is off (`Infinity`): it would remove everything.
- **A create parked longer than its key lives is not sent** (decided by the
  owner on 2026-12-03). Before the parked writes are resumed, and after the
  cache is claimed (ADR 0011), `setAsideExpiredWrites`
  (`shared/api/unsaved-writes.ts`) takes every paused write whose variables
  carry an `idempotencyKey` and that was made (`submittedAt`) more than
  `KEY_LIFETIME` ago out of the queue, and keeps it in the unsaved list
  (ADR 0010) with the code `expired`. The list says it waited too long and may
  already be saved, and asks the person to look for it among the operations.
  Retry, Put right and Remove are offered as for any refusal: with the key
  forgotten, neither Retry nor Put right is protected from a second row, and
  the person decides after checking.
- **`KEY_LIFETIME` is a day short of the server's limit**
  (`IDEMPOTENCY_TTL_DAYS`, now in `packages/contracts`, read by both the API
  and the web app), for a device clock that runs ahead.
- Corrections and deletions carry no key and set a state (ADR 0008); they are
  sent however old they are.

## Considered options

- **Send an expired create anyway.** Simplest, and the duplicate needs a lost
  answer followed by a month without the app online. But the duplicate would
  be silent, in a money journal.
- **Drop an expired create with a notice.** Loses the only copy of what the
  person did; ADR 0010 keeps every write until the person decides.
- **`throttleTime: 0` for the whole cache.** Saves every write at once, but
  serialises the whole cache on every fetch.
- **Save from a separate subscription to the mutation cache** next to
  TanStack's. Two writers of one IndexedDB entry, where the throttled one can
  land an older snapshot after the newer one.

## Consequences

- Closing a tab right after a write is parked, or after the unsaved list
  changes, loses nothing once the IndexedDB transaction has started; the only
  window left is the few milliseconds of the write itself.
- A page left within them after a write that was answered finds the lists from
  before it, less than a minute old. They are not taken for fresh: the time of
  the last write is kept in `localStorage`, which is written on the spot, and
  what is not newer than that is read again, and so is an answer dated later
  than now, by a clock put back since (`shared/api/last-write.ts`, TASK-211).
- A parked write and the unsaved list leave the device only through sign-out,
  another account signing in (ADR 0011), the person's own choice in the list,
  or the server's answer. The age limit no longer removes them. This supersedes
  the age-limit clauses in the consequences of ADR 0010 and 0011.
- Nor does TanStack's collector, in a tab left open past `gcTime`: everything
  under `['offline']` is registered with `gcTime: Infinity` on `queryClient`
  before the restore (`app/query.ts`, TASK-085). Nothing subscribes to the
  pending ids or the owner, so a week's `gcTime` would otherwise drop them from
  memory, and the next save from the device.
- An edit queued behind an expired create names its row by a pending id that
  the create never resolved; when it is sent it fails as `unsent_row` and joins
  the list too (ADR 0008, 0010).
- A write sent again from the list is a new mutation, so its age starts again
  from that moment, while its key may be older. Only a write refused as
  `network` that is retried offline and then waits another month can still be
  replayed under a forgotten key.
- The check runs when the parked writes are replayed: on a start and on every
  sign-in. A tab left open for longer than `KEY_LIFETIME` with a write parked
  in it is resumed by TanStack itself when the connection returns, unchecked.
- An expired write is listed by the owner its variables name, as every entry
  is (ADR 0010); every create that carries a key also carries `ownerId`
  (ADR 0012).
- Every save funnels through one wrapper, which is where the two-tab case
  (TASK-082) can merge another tab's parked writes before writing.
