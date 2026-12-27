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
  and the release.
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
- If a stale tab of a previous person (ADR 0014) saves before it learns who is
  signed in, the current person's stored writes that no open tab holds are
  dropped.
- Each save reads and parses the stored cache. A save with only new answers
  still goes at most once a second (ADR 0013).
- A save that fails is logged by its error's name only, since the cache holds
  amounts. `createAsyncStoragePersister` used to swallow the failure silently.
