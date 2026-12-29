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

## Amendment 2026-12-29: a record says how long ago it was made (TASK-183)

A queue keeps the order of one device. It knew nothing of another: a balance typed at noon
without a connection reached the server in the evening as the evening's balance, and went
over a Transfer entered on the laptop in between. A receipt on no Account that was sent
after a close belonged to the new month, although it was typed before the close.

- **An age, not a time.** The three creates that move a balance (a balance, a Transfer, an
  Inflow) carry `written` in the body: `ago`, the milliseconds from the press to this
  request, counted anew at every try and right before the request, after the wait for a
  session (`bodyNow`): a phone may sleep through that wait. The clock of a phone may be
  wrong, but it is wrong the same way at both ends of the wait. The server counts back from
  the moment the request came in, before it waits for the lock of the Account. `written` is
  no part of the fingerprint of the `Idempotency-Key` (ADR 0007), so a repeat after a lost
  answer is still the same request.
- **The server does not take it on trust.** A negative age is now. One over 30 days, the
  life of a key, dates nothing: the record is made as of now, but the question below is
  still asked. A balance or a credited Inflow is never put before the newest entry of its
  Account. An Inflow whose own day had not begun anywhere by the moment told is dated by
  the server: the clock of the device is wrong. Nonsense is taken for nothing said. A
  record is never refused for its age.
- **The server asks, it does not work it out.** Entries that came to the Account after the
  press, whatever day they are dated by, are either in the typed balance or not, and only
  the person knows. A balance is refused with 409 `balance_moved` and both numbers: as
  typed, and with the later entries added. A Transfer or a credited Inflow with a balance typed by hand after it is refused
  with 409 `balance_written_since`, for that balance may count it already. Nothing is
  written before the answer. The question stands on the card in the list of unsaved
  writes, and an open sheet says it in words.
- **A number is offered only where it is right.** A Transfer or an Inflow the person knew
  of and somebody has changed since is noticed too (`transfers.updated_at`; the entry of an
  Inflow is made anew by an edit). What it was before is not kept, so there is no telling
  how much of it the typed balance holds: `together` is null, and the card shows what is on
  the Account now and asks for the balance. The same goes for an entry that was shown and
  is gone.
- **The question names the operations** (`since`: what, when, how much; three of them, and
  `more` for the rest) and its buttons answer it. They come with the refusal, from the
  request that asked: the app reads no journal for it and logs nothing of it. Asked a second
  time, it is about what the person typed at first, not about the number they chose since.
- **A device is not asked about itself.** `after` names the keys of the creates made
  before this one, answered or not; what they have made is known to the person. It is known
  as it was made: the answer is stored with the key, and a Transfer or an Inflow that holds
  another amount on the Account by now was changed elsewhere. That one is asked about, with
  no sum offered. A create is known by its key, so this holds for a lost answer too.
  `edits` names the Transfers and Inflows it had changed by then, with what each change
  leaves on the Accounts: a record that holds another amount was changed by somebody else as
  well. Every change is named and not the last alone, for the later one may be refused. A
  deletion and a corrected balance leave the server nothing to ask about, so they are not
  named.
  Another tab is the same device: a tab remembers what it has seen the others hold in the
  shared queue (ADR 0018) and names what was made before its own write. It remembers the
  writes of the person signed in and nobody else's, and forgets them with the person.
- **An answer is about what was shown.** It goes out as `written.over`, the newest entry of
  each Account on the card. Whatever lies over that entry by then is asked about anew,
  and so is everything if the entry is gone.
- **An Inflow on no Account** gets `created_at` from the age, so it counts in the month it
  was made in (`sideOfClose`), as it would have with a connection. The frozen balances,
  rates and plan of a closed month do not change; its result does, since it is worked out
  from the Inflows every time. The answer names that month (`closedMonth`) and the app
  says so. A credited Inflow and a Transfer keep the server's time in `created_at`: they
  move the balance now, and that is the side of the close they are on.

Neither side needs the other to be new. An old web sends no `written`, and an old API
drops it: both behave as before. The queue of an old web has the time of the press in it,
so the new one sends its age too, and names what lies before it in that queue. If the page
is opened anew when a part of that queue has gone out already, the rest may bring one
question too many. It can happen once, at the update, and was left as it is.

**Turned down.** Adding the later entries to the typed balance without asking counts the
money twice when the person had them in it. Taking the time of the device puts records in
the future or in a closed month whenever its clock is off. A column for the moment of the
press would need a migration and tells nothing the age does not.

**What it does not cover.**

- The age is off by the time the request is on its way. Something entered elsewhere within
  that time after the press is not noticed. With a good connection it is a fraction of a
  second. With a bad one a request may take many seconds, and all of them count: a Transfer
  that came in the 12 seconds a balance was on its way is covered in silence.
- A tab that is opened anew after another one has sent its writes, and still holds a later
  one of its own, no longer knows of them and may bring a question nobody needed.
- A record deleted elsewhere after the press, or a balance corrected there, leaves no trace
  to ask by, also when the device has named it as its own. It would take a column or a
  journal of changes, and so a migration.
- Any change of a known Transfer or Inflow elsewhere is asked about, a note alone too: the
  row says that it was changed and not what was. `updated_at` is when the transaction of the
  change began, so one that waited for a lock may look that much older than it is.
- A clock that is moved between the press and the sending moves the age with it. Put
  forward, it may bring a question nobody needed; put back, it may leave one out.
- One device can meet the question in one case: a refused Transfer or Inflow is sent again
  from the list after a newer balance was typed. It is a fair one, for the balance may
  count it.
- An Inflow that arrives in the same instant as a close elsewhere may be told the wrong
  month. Its place in the results is right, for they are worked out anew.
