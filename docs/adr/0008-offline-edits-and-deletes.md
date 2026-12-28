# 0008 — Offline edits and deletes: one queue per journal, pending ids, no key

Status: accepted · 2026-12-03 · TASK-036

## Context

Phase 3 parked only three writes offline: recording a balance, creating a
Transfer and creating an Inflow. Editing or deleting any of them waited for the
network, so a typo in a receipt added on the metro could not be fixed until the
train came out of the tunnel. Parking those writes too runs into three problems:

- **Order.** Only the newest Balance entry on an Account may change, and every
  one of these writes adds, changes or removes an entry. Two writes replayed in
  parallel, or in another order, can each be valid alone and be refused together.
- **A row the server has not seen.** A receipt created offline is on screen
  under an id the device made up. An edit of it must reach the server under the
  id the create is given — which does not exist until the create has answered.
- **A repeat.** A PATCH or DELETE whose answer was lost is sent again. ADR 0007
  gave creates an `Idempotency-Key`; edits and deletes have none.

## Decision

- **One queue for the journal.** The nine writes that touch Balance entries —
  record, edit and delete a balance; create, edit and delete a Transfer and an
  Inflow — share one TanStack mutation scope, `journal`
  (`JOURNAL_SCOPE`, `modules/accounts/offline.ts`). They reach the server one at
  a time in the order they were made, live and when a parked queue is replayed.
  The id is stored with every parked write and must never change.
- **Pending ids.** A receipt created offline is shown under
  `pending-<its create's Idempotency-Key>`. When the create answers, the link
  from that id to the real one is put in the query cache
  (`['offline', 'pending-ids']`, `shared/api/pending-ids.ts`), which the
  persister writes to IndexedDB with the parked writes and sign-out clears with
  them. An edit or delete resolves its id when it is sent. If the create was
  refused there is nothing to change: the write fails with `UnsentRowError`,
  which is never retried, and the screen is left to the refetch.
- **No key on PATCH and DELETE.** The API is unchanged. Every PATCH here sets a
  state rather than applying a change: an Inflow is reverted and re-applied, a
  Transfer is recomputed from the balances before it, a Balance entry takes the
  values it is given. A repeat writes the same thing again. A DELETE answered
  `404` counts as done on the client (`goneIsDone`): the row is gone either way.
- **The refetch waits for the queue.** After a write in the queue settles, its
  refetch is held until the queue has drained (`invalidateWhenDrained`), so a
  refetch between two queued writes cannot paint over the second one's
  optimistic patch.
- **Parked means no connection.** A write waiting online behind another one in
  the queue is paused too, but it is not parked: the form waits for it.

## Considered options

- **A key on PATCH and DELETE**, as ADR 0007 expected: `createOnce` widened to
  six more routes, and a repeated DELETE answered with its first `204`. Turned
  down by the owner on 2026-12-03: the client gets the same outcome from the
  `404`, and every PATCH already repeats safely. To revisit if a PATCH ever
  changes a row relative to its current state.
- **Client-generated ids**: an edit could name its row from the start, but every
  create contract and every journal table would change for what a client-side
  map does.
- **A queue per module**: simpler to name, but a Transfer could then overtake a
  balance recorded before it on the same Account.

## Consequences

- A PATCH added later that changes a row relative to its state (add X, move by
  Y) is not safe to repeat and needs a key.
- Writes go out one at a time even online. A second save made while the first
  is still on its way waits for it.
- The pending-id map and the parked writes live in one persisted cache. Whatever
  keeps parked writes across a release (TASK-067) has to keep the map with them,
  or edits queued behind a create that already went out lose their row.
- A parked write the server refuses on replay is rolled back without a word, as
  parked creates already were.
- Which version of the record an edit was made over goes out with it since ADR 0031, and is
  stored with a parked one. It is not a key: a repeat is recognised by the record itself.
