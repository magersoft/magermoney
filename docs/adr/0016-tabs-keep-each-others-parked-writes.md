# 0016 — Tabs keep each other's parked writes in the one stored cache

Status: accepted · 2026-12-03 · TASK-082

## Context

Every tab persists its whole query cache to one IndexedDB entry, and until now
the last tab to save replaced everything the others had saved (ADR 0011). A
write parked offline in one tab was lost when another tab saved after it and
the first tab was closed before saving again. The same went for the unsaved
list (ADR 0010) and the pending ids (ADR 0008), which exist nowhere else either.
On a phone the PWA is usually open once. On a computer a person often has two
tabs open.

What TanStack Query 5.102.8 offers does not cover it:

- `broadcastQueryClient` (experimental) syncs the query cache between tabs, not
  mutations.
- A persisted mutation carries no id (`mutationId` is a counter local to one
  `MutationCache`), and `hydrate` builds a new mutation for every persisted
  one without looking for duplicates. Hydrating another tab's snapshot into a
  live client would double the writes the client already holds.

## Decision

Decided by the owner on 2026-12-03: each save merges what is already stored.

- **A save keeps what only the other tabs put in the store**
  (`withOtherTabs`, `shared/api/other-tabs.ts`). From the stored cache it
  takes the paused writes, the unsaved entries and the pending ids that this
  tab never held. A write is matched by what it is: its key, its queue, when
  it was made and its variables. ADR 0021 now matches an unsaved entry by
  its id and refusal revision against the tab's last committed local list, and
  the pending ids are a union. Whatever this tab held and no longer holds
  stays gone: a write that went out, an entry the person removed, what a
  claim took away. A cache the tab restored counts as held.
- **Reading and writing are one transaction.** `sharedWithOtherTabs` saves
  through idb-keyval's `update`, a single readwrite transaction. IndexedDB runs
  those one at a time, so two tabs saving at once, for instance when the
  browser closes both, each keep the other's writes.
- **Only the person's own.** A stored write or entry is kept when it names the
  person this tab's cache is claimed for. The stored pending ids are kept when
  the stored cache was claimed for that same person (ADR 0011).
- **A tab claimed for nobody does not decide whose the cache is.** If the
  stored cache names its person, it stays as it was: answers, owner, time
  stamp, release and pending ids. The tab adds only the writes and unsaved
  entries it holds that name that person. Only when neither cache says is
  everything kept, and the claim that follows sorts it out, as for a cache
  written before owners were kept. Added after the money-invariants review:
  an ownerless save that kept another person's pending ids would have passed
  them through `claimCache`, which keeps pending ids when no owner is
  recorded.
- **In the order they were made.** The merged writes are ordered by when they
  were made, so on the next start the journal queue (ADR 0008) replays them
  in that order. The unsaved list is ordered by refusal, oldest first.
- **Everything else is this tab's**: the answers, the owner, the time stamp
  and the release. The owner record of a cache already claimed for the same
  person stays as it is stored (TASK-144, below).
- **The stored cache is read item by item.** A write or a query this release
  cannot read is left out of the restore and of the merge, so it cannot fail
  the rest. A stored value that is not a cache at all, such as invalid JSON,
  is written over, as every save used to do. Without this, one bad value would
  stop every save of every tab.
- **Other tabs' writes never enter this tab's memory**, so this tab never
  sends them. The tab that made a write sends it, and a closed tab's writes go
  out with the next start of the app.
- The key (`REACT_QUERY_OFFLINE_CACHE`) and the stored format are unchanged.
  `createAsyncStoragePersister` is replaced only because it cannot read and
  write in one transaction.

### Another person's snapshot (TASK-144)

A tab the phone froze can still belong to A after B signed in. Its next save,
as it went to the background or got a late answer, replaced B's snapshot with
its own. B's parked writes were in that snapshot and, with B's tab closed,
nowhere else. Since 2026-12-27:

- **Only the person signed in on the device replaces another person's
  snapshot, or starts one.** When the stored owner is not this tab's, the save
  reads whose session the device holds, inside the same transaction
  (`isOutdated`). B's tab taking over after a sign-in finds its own person
  there and claims the cache as before (ADR 0011). A tab that finds anyone
  else, nobody, or a session it cannot read leaves the stored value unchanged.
- **The session is read only when the owners differ.** One person's saves, in
  one tab or two, cost no more storage reads than before.
- **An empty store counts as a difference.** A person's explicit sign-out
  leaves nothing behind, and their stale tab must not bring it back.
- **A refused tab catches up.** It reads the token, which is how a tab learns
  whose the session is (ADR 0014), and follows it: the cache is claimed and
  the screen replaced (ADR 0017). `shared` knows none of this. `main.ts` gives
  it the two functions it needs (`followDevice`).
- **A tab deletes only the cache it knows.** Word of a sign-out can reach a
  frozen tab after someone has signed in again. The tab ignores the word if it
  already follows whoever is signed in, and `removeClient` deletes the stored
  cache only under the claim this tab restored or last saved. Signing out in
  the tab itself (`signsOut`) also deletes a newer claim of the same person:
  an explicit sign-out leaves nothing of theirs on the device (ADR 0011).
- **A claim is the stored owner and when they took it** (`claimOf`). Tabs of
  one person keep the stored record, so another time means that someone else
  had the device in between. After A, B and A again, a write that A's sleeping
  tab holds is missing from the store because B's claim dropped it, not
  because another tab sent it. The tab cannot tell if it was sent before that,
  so it is neither sent again nor let go: it joins the unsaved list with the
  code `owner_changed`, and A decides (ADR 0010). Refused entries that left
  the store the same way are stored again. A write whose request was already
  on its way is not covered: see Consequences.

## Considered options

- **Tab liveness through Web Locks.** Every tab holds a lock for as long as it
  lives and tags its writes. A starting tab takes only the writes of closed
  tabs, and a live tab takes over a tab that closes. That removes sending the
  same write from two tabs and the wait for the next start. It costs about
  twice the code and a new field in a stored format. Possible later on top of
  this decision. Taken up in ADR 0018.
- **One leading tab** that alone writes IndexedDB, with the others handing
  their writes to it: a protocol for moving mutations between tabs and for
  handing the lead over, and a window in which a write can be lost while the
  lead changes.
- **Syncing memory over BroadcastChannel**: every tab would hold and send every
  write, without the optimistic snapshot its own tab took.

## Consequences

- A write parked in one tab no longer disappears because another tab saved.
  This replaces the last consequence of ADR 0011, under which the last tab to
  write the cache won.
- A write parked in a tab that was then closed waits in the store until the
  app starts again. Tabs that are already open do not pick it up. Where the
  browser has Web Locks, ADR 0018 hands it to an open tab.
- A tab that starts restores every stored write, including the ones another
  open tab still holds, and both send it. This was already the case before.
  A repeated create gets its first answer (ADR 0007), and a correction sets a
  state (ADR 0008). But two tabs' corrections of one row can arrive in the
  wrong order, so an older value can land after a newer one. Left for a
  later task, as the owner asked; ADR 0018 closes both where the browser has
  Web Locks.
- ADR 0021 closes the original unsaved-list limitation. Saving an unchanged
  local copy cannot restore a removed entry, and removing a previous version
  cannot erase a later refusal in another tab.
- A stale tab of a previous person no longer drops the current person's stored
  writes (TASK-144). What it could not store itself stays in its memory until
  it follows the session, and then goes by ADR 0011, with a notice (ADR 0017).
- If A's session ended with nobody signed in since, and the store holds B's
  cache, A's tab cannot store a new write until A signs in. Closed before
  that, it loses the write. The other choice was to lose B's; keeping both
  queues side by side was not worth a second stored format. The sign-in screen
  says that the write is only in this tab, the browser asks before the tab is
  closed (`useOnlyHere`; iOS shows no such question), and Google opens in
  another tab, so signing in does not unload this one.
- After A, B and A again, a request that left A's tab before it slept, and
  broke off once A was back, leaves its write in that tab's memory only: it is
  not stored, and there is no `owner_changed` entry for it. While the tab is
  open it is sent again, with the same key, as soon as there is a connection.
  If the tab is closed first, the write is lost and nothing says so. It was
  the same before TASK-144.
- A tab still running a release from before TASK-144 saves the old way until
  it is reloaded (ADR 0021).
- Without Web Locks a tab does not compare its writes with the store, so after
  A, B and A again it sends what it holds. A create carries its key
  (ADR 0007).
- Each save reads and parses the stored cache. A save with only new answers
  still goes at most once a second (ADR 0013).
- A save that fails is logged by its error's name only, since the cache holds
  amounts. `createAsyncStoragePersister` used to swallow the failure silently.
