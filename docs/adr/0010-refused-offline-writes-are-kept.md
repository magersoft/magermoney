# 0010 — Offline writes the server refuses are kept until the person decides

Status: accepted · 2026-12-03 · TASK-072

## Context

A write parked offline (ADR 0007–0009) is sent when the connection returns.
By then the server may refuse it. The account may have been deleted. A later
balance may make a backdated transfer no longer the latest. Or the release
may no longer know the write. TanStack then rolls back the optimistic patch,
and the write is gone. The form that made it closed long ago, saying it was
saved on the device. Nobody is told that the write never reached the journal.

## Decision

Decided by the owner on 2026-12-03:

- **Kept with the parked writes.** `watchUnsavedWrites`
  (`shared/api/unsaved-writes.ts`, registered by `registerOfflineWrites`)
  watches the writes nobody waits for: those parked offline and those restored
  from IndexedDB. When one fails, it is kept under `['offline', 'unsaved']`.
  The list crosses restarts and app updates with the parked writes
  (ADR 0009), and sign-out clears it. Each entry stores the key, the
  variables, the status and code, when the write was made and when it was
  refused. It stores no message.
- **Shown above every screen, not in a toast.** A card in `AppShell`'s
  `notice` slot counts the writes and opens a sheet. The sheet lists each
  write: its kind, what it was about, the amount in its currency, when it was
  made and why it was refused.
- **Three actions.**
  - _Retry_ sends the same variables, so the same Idempotency-Key, through
    the same queue. If only the answer was lost, ADR 0007 returns the first
    result instead of writing twice.
  - _Put right_ exists for the three creates: balance, transfer and inflow.
    It opens the same form on what the write held. It is the same record, so
    it goes out under the same key, changed or not (TASK-152): the refusal gave
    the key back (ADR 0007). Once saved, the refused write leaves the list, and
    no other one does: the answer may come when another is open in the form.
    It used to take a new key. When its answer was lost, the write was still in
    the list, and Retry sent it under the old key and made a second row.
  - _Remove_ forgets the write and sends nothing.

  Corrections and deletions get Retry and Remove.

- **Another account's writes are neither shown nor stored.** The check
  compares the owner recorded in the write (`variables.ownerId`) with the
  signed-in user. It does not look for `ForeignWriteError`, because a write
  can fail before the owner guard runs: a key the release no longer
  registers, or a request in flight at sign-out. The failure is logged by its
  key and code only.
- **A write this release cannot send** (`UnreplayableWriteError`, ADR 0009)
  is shown as a generic row with only Remove.

Added during review, not by the owner:

- The list is filtered by owner again where it is read. It comes back from
  IndexedDB without passing the watcher, so a sign-out that never ran would
  otherwise show the next account someone else's amounts. Put right would
  also send them again under the new account.
- Put right is not offered when the refusal was `network`. The server may
  have written the row and only the answer was lost. Retry sends the same
  request under the same key and settles it, with nothing to ask. The card says
  that the write may be saved already, and to look before it is removed; the list
  as a whole says that the server has not confirmed these, and neither that there
  was no connection nor that all were refused (TASK-165).
- A write put right with the answer lost may be saved with other values than the
  list holds. Retry is then refused with `idempotency_key_reused`, and the card
  says that it is saved, differently (TASK-152).
- A form opens only on a draft that the contract schema parses. A draft is
  never cast.
- A DELETE answered with 404 counts as done (`goneIsDone`, ADR 0008) and
  never reaches the list. When the list already says that the account or
  source is gone, the card does not add the general "not found" reason.

## Considered options

- **A toast at refusal.** It is gone in seconds. A refusal on start-up
  replays before anyone is looking.
- **Keep the list in memory.** A reconnect is often a restart, and the
  restart would lose the list.
- **Put right for corrections and deletions too.** The row a correction
  touches may have changed since. The form would open on a state the person
  no longer sees.
- **Filter foreign writes by error class.** That misses every failure that
  happens before the owner guard.

## Consequences

- A refused write stays until the person acts on it. Only sign-out, another
  account signing in on the device (ADR 0011) and the cache age limit
  (`PERSIST_MAX_AGE`) remove it otherwise.
- The variables of a refused write become a stored format, like those of a
  parked write (ADR 0009). `describeUnsaved` reads them defensively. When it
  cannot read a field, the row shows the write by its kind alone.
- Remove has no undo. The list names what will be lost before the person
  chooses.
- The persister throttles its saves by one second. A reload inside that
  second brings a removed row back.
