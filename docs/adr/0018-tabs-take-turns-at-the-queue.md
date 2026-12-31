# 0018 — The tabs on a device take turns at the queue

Status: accepted · 2026-12-03 · TASK-090

## Context

ADR 0016 keeps every tab's parked writes in the one stored cache, but leaves
three gaps it names:

- A tab that starts restores every stored write, including those another open
  tab still holds, and both tabs send it.
- Two tabs' corrections of one row can go out in the wrong order. Each tab
  sends its own queue, and the first tab to hear the network come back goes
  first.
- A write parked in a tab that was then closed waits for the next start of
  the app.

TanStack orders a scope (the journal, the profile) inside one client only, and
goes on with a write paused in the session only in a tab the person can see.
A tab in the background therefore cannot be relied on to send its own writes.

## Decision

Decided by the owner on 2026-12-03:

- **Tab liveness through Web Locks** (the option ADR 0016 set aside). Each tab
  holds `magermoney:tab:<id>` for as long as it is open. The browser lets go of
  the lock however the tab ends. The id is new on every load. A tab also holds
  `magermoney:shown:<id>` while the person can see it (`shared/api/tabs.ts`).
- **The tab in view takes the parked writes of a tab in the background**: a
  write parked offline, restored, or held while nobody was signed in, whose
  form has closed. A write an open form in the background tab still waits for
  stays with that tab.

Added during the work, not by the owner:

- **Every stored write names the tab that holds it** (`holder`), and says
  whether a form there still waits for it (`waitedFor`). Only that tab sends
  it. A starting tab restores only the writes of closed tabs and the writes
  that name no tab: those stored before this release, or by a browser without
  Web Locks. Taking a write is a compare-and-swap in one IndexedDB transaction,
  so two tabs that start together never both take it.
- **One turn at a time per queue.** The tab whose turn it is holds
  `magermoney:queue:<scope>` (`shared/api/queue-turns.ts`). In its turn it:
  - takes the queue's writes that no open tab can send: those of closed tabs,
    those that name no tab, and those parked in a tab out of sight with no form
    waiting. It takes only the signed-in person's writes, and without the
    snapshot of the tab that made them (ADR 0009);
  - sends the queue's oldest writes, by when they were made, for as long as
    they are its own;
  - yields when an open tab holds an older write, and tries again when that tab
    gives word or closes;
  - writes the cache to the device before it lets the lock go, so that the next
    tab sees what was sent.
- **Only a visible, signed-in tab takes turns**, after the cache is claimed
  (`replayOfflineMutations`). A fallback read can restore answers without
  claiming any writes (TASK-228). Even offline, a turn then recovers writes
  with no holder or one whose tab lock has been released, so the screen can
  count them. Sending and taking a live tab’s writes require a connection.
  `SessionMutationCache` holds each write until a turn releases it. Inside a
  scope the turn replaces TanStack's own order, which puts a taken write
  behind the tab's own newer ones.
- **A write taken from a tab is dropped from that tab's memory**, without
  being sent and without a rollback, and that tab's screens are fetched again.
  A tab learns of it from the store: either the write now names another tab,
  or it is gone although this tab stored it. A save never brings back a write
  that another tab has taken.
- **The tabs give each other word** over the BroadcastChannel
  `magermoney:queue`. They post when a save or a takeover changes who holds
  what, and when a tab is shown or hidden. A message carries nothing; the store
  says what changed. A live tab also waits on the `tab` lock of every tab whose
  writes are stored, to learn when it closes.
- **The ids the server gave rows created offline** (`PENDING_IDS_KEY`) come
  with a taken write. A correction taken from another tab may name its row by
  a pending id that only that tab saw answered.
- **Without Web Locks nothing changes**: no tab, no turns, ADR 0016 as it was.

### What another window reads after a write leaves the queue (TASK-234)

A window can read the previous balance just before another window sends
a parked purchase. That answer may still count as fresh on return. A frozen
window can even miss both messages about the purchase.

The transaction that removes a parked write also advances a marker for
each affected query family in the same owner's snapshot (`drained`). Each
marker holds the queue name, the sending tab's random id and a counter.
The message still carries nothing. A window compares markers when it hears
from another tab and on return. It refreshes the changed families once
visible and online, after its own writes in that queue have settled. It
keeps inactive lists stale until a screen needs them. Switching windows
alone calls no API.

An older sender leaves no markers. The new window remembers which families
had parked writes when it read the queue, including at startup. When a
family disappears it asks for that list again. With an older sender there
is no way to detect a write whose entire lifetime the reader missed.

### What “saved on this device” means (TASK-229)

A parked write counts on screen at once. The form confirms that the device
has it only after the IndexedDB transaction completes. The first snapshot
can precede the optimistic update to the balance. The confirmation matches
both the variables object and its current submission time, which changes
when the update is applied. Another write's successful save proves nothing
about this one.

After three seconds without confirmation, or on refusal, the form keeps its
input and warns against closing the app. A new write opens the warning
again over its own sheet. Retry flushes the same cache through the same
serialized writer. It never submits the form again. The app also retries
when it returns to the foreground and after 2, 4, 8, 16 and then every 30
seconds while writes still lack confirmation. The timer starts only once
the previous flush finishes. A button press or a return while it is still
running joins that attempt. The original transaction can still confirm
the write. A server answer takes precedence if it arrives first. Closing the
app before either confirmation can lose the write.

## Considered options

- **Leave the parked writes of a tab in the background to that tab.** They
  would stay until the person looked at it again, and would hold up every
  newer write of the same queue in the other tabs.
- **Take every write of a tab in the background**, including one an open form
  waits for. That form's promise would never settle, and its button would keep
  spinning.
- **One leading tab** that sends for all. Rejected in ADR 0016: it needs a
  hand-over protocol, and a write can be lost while the lead changes.

## Consequences

- Each stored write is sent by one tab, and the writes of a queue go out in the
  order they were made, whichever tab made them.
- A write parked in a tab that was closed goes out from an open tab, without
  waiting for the app to start again.
- A write an open form waits for in a tab out of sight holds up the newer
  writes of its queue in the other tabs until the person looks at that tab or
  closes it.
- A tab the browser froze or put in the back-forward cache keeps its locks and
  its writes. The others treat it as open and out of sight.
- A tab still on the previous release tags nothing and restores everything.
  While one is open, a write can still go out twice, as before.
- Waiting on another tab's lock may keep Chrome from freezing that tab.
- Each send of a queue write takes one lock and one read of the stored cache.
  A takeover also takes one IndexedDB transaction. A turn ends with a save.
- `holder` and `waitedFor` are new fields of the stored format. Older releases
  ignore them and keep them when they save another tab's writes.
