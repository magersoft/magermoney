# 0021 — Updates wait for consent or closed windows and a replay stays until its answer

Status: accepted · 2026-12-27 · TASK-106

## Context

When a parked write resumes, TanStack clears `isPaused` before the API answers.
Its default dehydration filter then leaves the write out of the next save.
The prompt save (ADR 0013) removes the only copy from IndexedDB. A new service
worker used to activate immediately and reload the tab, cutting off a request
that might never have reached the API. The reload also cleared unfinished forms.

Keeping everything marked `pending` for replay goes too far. TanStack still
reports that state after the answer while a screen reads fresh data in
`onSettled`. Restarting during that read would repeat even a refused write.
A repeated PATCH could overwrite a later edit. A retry from the unsaved list
could also leave its original card behind when the window that started it closed.

A second race concerns the optimistic snapshot. A tab can save a previous
release's write under its own buster (ADR 0016). On the next start the buster
matches, so the release check in ADR 0009 alone cannot protect the new cache
from a rollback to old answers.

## Decision

- The worker installs in the background with `registerType: 'prompt'`. On
  returning to a visible, online window, the app checks for updates at most
  once an hour. It shares the time in local storage when available and keeps
  it per window otherwise. The browser's own checks remain independent.
  Without confirmation the incoming worker waits for all windows controlled
  by the previous worker to close, including installed PWA windows. This also
  protects the first rollout to a client without the new notice.
- A waiting worker or an update activated elsewhere brings up a notice.
  Choosing Update always warns that this window's unfinished input will be
  discarded. Cancel keeps the form. Confirmation is disabled during an active
  write. On confirmation this window asks a waiting worker to activate, waits
  for control, flushes the queue to IndexedDB and checks again for consent and
  active writes before reloading. A failed save prevents the reload. Paused
  writes can cross the release. Other windows keep running their own code
  and forms even after the controller changes.
- Offline writes load their senders and success handlers at startup
  (TASK-231). Checking a second edit against the first answer still needs
  `edit-conflict` on demand. A production build follows the imports from
  `offline-writes.ts` and fails if a late script or its dependencies would
  be unavailable after an update.
- Before Workbox removes old files, the installing worker stages the retired
  `/assets/edit-conflict-<hash>.js` and, for older windows, `send-spend`
  from the outgoing precache. Only activation rotates the copies. Two previous
  releases cover a window that misses one update. The third activation drops
  the oldest copy, even when no scripts changed. The current manifest takes
  precedence. Only exact same-origin script requests without a query can use
  the copies. No network or API response enters these caches. The old window
  keeps its form and queue ownership throughout.
- On startup, seed TanStack's online manager with an offline browser's
  reported state before restoring writes. The new document may receive no
  offline event. Reconnecting resumes the queue without a manual retry.
- `persistOptions` keeps paused mutations and also pending, unattended writes
  registered for replay. A write being sent stays in memory as running.
  `withOtherTabs` parks its stored copy so restart still applies the owner
  and expiry checks and can resume it without Web Locks. The same key,
  variables, queue and submission time travel with it.
- The mutation cache commits the outcome after the pending-id mapping or
  rollback and before the screen's `onSettled` reads. It excludes the answered
  write from every subsequent save. Success removes it from the stored queue.
  A final refusal replaces it with an unsaved entry in the same snapshot
  (ADR 0010). The cache waits for persistence before letting the screen refetch.
  A retry carries the original card id and creation time in its mutation
  metadata. Only the retry is stored while it runs, so a restart or takeover
  leaves no card on success and exactly one on another refusal.
- When two caches merge, writes crossing a buster lose their snapshot, including
  when a tab with no owner adopts the stored cache. A Web Locks takeover also
  clears the snapshot in the transaction and in the copy returned to TanStack.
  This covers caches already mislabeled by older clients. Starting a tab and
  taking a turn now follow the same rule (ADR 0018).

## Merging unsaved entries (supersedes the entry rule of ADR 0016)

For one person's write the device holds one queued operation or one unsaved
entry until acceptance, then neither. Dismissal explicitly abandons the write.
The entry id identifies the original refusal across retries. The first version
uses the id itself, including entries from earlier releases. Each new refusal
of a retry, including expiry, gets a fresh random revision. Taking a turn,
restoring, hiding and saving never mint revisions. Two replies can share a
timestamp, so time does not identify a version.

Each tab remembers the versions in its **local** list at restore or its last
successful save. A transaction starts with the current stored list for the
owner and applies only changes since that baseline.

- Unseen and unchanged entries give the tab no say. The stored version wins,
  including its absence. An old window cannot republish a card by saving.
- Removing a local entry can remove only that exact stored version. A new
  local refusal publishes its own version. A tab that took the retry can
  publish its refusal even if it never held the original card.
- A retry moves the entry to the queue in the same snapshot. Its metadata
  carries the original id and creation time. The queue represents it even if
  the button is still waiting in memory. Acceptance removes the queue item
  without adding a card. Another refusal replaces it with the new version.

After commit, advance the baseline to the submitted local list, excluding
entries seen only in the merge. A failed transaction leaves it untouched.
No shared deletion log is needed. A tab can forget a removed version after
its local removal commits or when it closes. Each stale tab still has its own
baseline and a new tab starts from the committed state.

The same commit boundary applies to queue ownership. A successful `put` can
still be rolled back. Only after the transaction completes may the tab treat
a missing write as evidence that another window took it.

On startup retry a failed read once. If listing the other windows or claiming
the queue failed, read without claiming any writes. The next queue turn checks
again. An unknown set of open windows cannot establish that a holder closed.
On devices without Web Locks a successful retry restores the queue directly.

TanStack calls `removeClient` for a missing or falsy timestamp, an expired
cache, a mismatched release, or an exception during restore or hydration.
None of these warrants deleting the queue. The adapter catches restore
failures and gives TanStack a no-op removal method. Only explicit sign-out
deletes the snapshot. A change of owner filters out the previous owner's
writes and cards (ADR 0011). For old or incompatible answers, `acrossReleases`
keeps the queue and its bookkeeping and drops the answers and rollback
snapshots (ADRs 0009 and 0013).

The offline upgrade from `ec35f939` can reuse fresh answers. The response
shapes are unchanged. Only the end of the inflow window moved, so Home
accepts the earlier key within that same month. Restore and the first save
both recognise this release. The owner and age checks still apply and
writes crossing versions still lose their rollback snapshots. Remove this
exception before changing the answer shapes.

At startup each read or claim opens its own connection to the original
`keyval-store` database. A shared pending open would strand the retry too.
A late connection closes without starting a transaction. The claim still
reads and writes in one transaction. Ordinary saves and sign-out have no
new deadline.

One watchdog measures inactivity from the first Web Locks query. Listing
tabs, opening a connection, reading the snapshot (including the read inside
the claim) and confirming the claim each restart it. A healthy sequence
can take more than five seconds. There are finitely many steps. Network,
visibility and peer signals cannot extend startup.

The first timer firing always leaves a single 500 ms window for pending
events. The timer can run before a ready response even after a short pause.
We do not infer sleep from the wall clock. Only progress grants another window.

- For an IndexedDB open or read, the timer first fires after two seconds.
  If the window closes without an answer, retry as for a read error. During
  a claim, retry the read only if abort succeeds. If commit has already
  started, wait the remaining three seconds without an extra window.
  Silence leaves the outcome unknown.
- Only a timeout of the fallback read allows one final read on a new
  connection. A transaction in another window can hold up both reads for
  more than five seconds. The final open and read share one interval
  (two seconds plus the 500 ms window), so even a late open cannot buy
  another interval. Neither fallback retries a claim. With Web Locks
  the next queue turn checks ownership before replay as usual.
- For the list of tabs the timer first fires after five seconds. If its
  window closes without an answer, or a commit remains unconfirmed at the
  final deadline, retire the client. A late result cannot start a claim,
  publish a snapshot, replay a write or open a form.

During normal replay the watchdog bounds only the tab lookup inside a queue
turn. An unanswered lookup releases the queue lock without assuming any
holder closed. Signals received during that turn coalesce into one check
after unlock. A timeout alone never schedules another turn.

At the limit, after the last failed read, or if conversion or hydration fails,
protect the disk from the empty or incomplete client. TanStack never sees
the timeout. Keep the session gate closed, stop taking turns and release
this window's locks. A peer can then recover from the committed snapshot.
Retry reloads this window with a fresh client and reads that same source of
truth. No form has mounted yet, so the reload loses no input.

Explain in the last interface language that this failure leaves entries
already on the server intact and that new entries cannot be saved offline.
Warn against uninstalling the app or clearing its data. Either could destroy
the only copy of a pending write. Suggest closing other app windows, retrying
and then restarting the phone or browser. We keep the recovery screen even when the
network works. A separate online viewer for this rare failure would need
its own privacy checks, fresh reads and write restrictions, increasing the
risk of disclosing stale data or bypassing the offline queue.

On a queue check, a window retires obsolete actions for versions it previously
committed or restored. Returning to the window triggers the same check even
after a missed broadcast. A click can still race another window's answer.
When moving a card into the queue the transaction compares its baseline
version with the stored one. Where Web Locks coordinate turns, the sender
waits for that transaction before granting a retry. A stale click loses its
turn as a write taken by another window would. Continuing an already stored
operation does not require the card it replaced.

Each click creates a separate local `retryAttempt` UUID in mutation metadata.
That is the queue identity until the attempt settles, including after takeover.
TanStack can set `submittedAt` twice while the optimistic snapshot is being
prepared. Using that timestamp to identify a retry could make its second save
look like a different click after the first save had already removed the card.
Older queued operations keep the identity from ADR 0016. The API still gets
the original Idempotency-Key, never the local attempt id.

## The worker is one file, and a stranded install is dropped (TASK-145)

WebKit sends `install` only after the page that called `register()` has
confirmed the registration (`SWServerJobQueue::install`, WebKit bug 215122,
open since 2020). If that document is stopped but still in memory when the
answer arrives, `SWClientConnection` does not find the job and nobody is told.
The worker stays `installing` with an empty precache. The browser's job queue
for the scope is blocked, so `register`, `update` and `unregister` never
settle while a window is open. About ten seconds after the last window closes
WebKit stops the worker and unblocks the queue. Registering the same address
then succeeds but reuses the dead worker, so the install still never runs.
Only a new browser process, `unregister` or a changed script starts it again.
Chromium does not wait for the page and is unaffected.

- The page can leave at any point between the download of `sw.js` and
  `install`. The generated worker loaded `workbox-*.js` and `shell-only.js`
  there, two trips to the server. `sw/sw.ts` is now the entire worker and
  must not import anything at run time. Its address stays `/sw.js`.
- Before registering, `clearStrandedInstall` looks for an install with no
  waiting or active worker behind it and calls `registration.update()`. The
  browser does the jobs of one scope in turn, so while an install lives the
  answer does not come. If it comes and the same worker is still `installing`,
  the browser has given the install up: the app unregisters it and registers
  afresh. Nothing is reloaded, and the query cache with the queue is not
  touched.
- Time and silence are not evidence. A slow file, a busy worker or a phone
  locked for an hour all look stranded to a timer, and an `unregister` queued
  behind a live install runs just after it became the working version. Asking
  the worker does not help either: a silent one may be alive. Whatever is
  unclear is left for the next launch: no connection (`update` is refused, and
  registering again would fail too), another worker in the slot, another
  window already looking (`navigator.locks`), or no locks at all.
- When `unregister` is sent the queue is free and the worker is dead, so no
  live install can finish in between. What remains is a release found by
  another window in that same instant. It would be dropped too and registered
  again at once.
- A blocked queue cannot be helped from the page. In the same session the app
  works online and tries again on the next launch. Tried once more in TASK-184,
  on Linux and a Mac: with the first install stranded, `register` (the same
  address or a new one), `update` and `unregister` never settle, and a reload, a
  second window, going back, or a visit to another site changes nothing. WebKit
  drops the job only with the process of the window that asked for it. A
  registration under another scope does go through, for it has a queue of its
  own, but only `/` covers the whole app, and a narrower one would stay in front
  of it for good and keep its addresses on an old release.
- The e2e that leaves the page during the start (`pwa-webkit.spec.ts`) meets this
  by itself on a busy machine. It lets a stranded install off when the state is
  exactly this one and the next launch mends it, and fails when all three rounds
  strand: that is how a worker of more than one file shows itself. The log says
  `install left to the next launch` of a test that passed, too.
- An install stranded during an update is left alone. The active worker still
  opens the app offline, and unregistering would take that away. The next
  release or a new browser process replaces it. The browser's own checks after
  a navigation do not wait for a page; only our hourly `update()` does.
- No test covers `cleanupOutdatedCaches()`. It matters only when a future
  Workbox renames its cache; check it by hand on such an upgrade.

## Considered options

- Reloading when the queue drains would still erase a form the person started
  meanwhile. Waiting only for closure can leave an installed app on an old
  release indefinitely. Consent belongs to the window where it was given.
- Keeping the write only until the request starts assumes delivery.
  Persisting every pending mutation would include screen-only actions with no
  replay handler (ADR 0012).

## Consequences

Closing or manually reloading a tab still discards unfinished input. Old
windows need a backwards-compatible API. On a later navigation, a missing
module still gets one full navigation via `installChunkReload`. A missing
async screen shows `RouteError` with its reload action.

If a window closes before the answer reaches IndexedDB, another window may
send the request again. A create keeps the original Idempotency-Key (ADR 0007).
The age check runs at cache claim on startup or sign-in and when taking over
stored writes. It sets expired creates aside as unsaved. As in ADR 0013,
reconnecting in the same long-lived window does **not** by itself check age.
After 32 days offline that window can still send a create whose key the server
has forgotten. Without Web Locks the multi-tab limits of ADR 0016 still apply.
A refused takeover relies on refetch even within a release.

## Local verification

From `apps/web`, with the usual local E2E environment exported, over the build
the regular suite has just used:

```sh
bun run build
bun run test:e2e:update
```

The command builds the same code once more as a previous release into
`.turbo/task-106/live`, and Playwright starts the preview and the API itself.
Each test swaps that release for a copy of `dist` during the POST and restores
it afterwards. The host for all three services must be `127.0.0.1`. CI runs it
in a separate job alongside the browser suites. To update from an older
revision instead, put its build there and run `E2E_PWA_UPDATE=1 playwright test`.

Both cases hold a balance POST before it reaches the API and check for a
single request and journal entry. One leaves the worker waiting until closure.
The other confirms after the POST and checks the other window's draft and
navigation. `app-update.test.ts` checks the interval and withdrawn consent.
`tab-turns.test.ts` covers interruption before the answer, during the next
read and during a retry for POST, PATCH and DELETE. Its deterministic matrix
checks each transaction and a fresh start across 72 orders of restoration,
takeover, response, visibility changes and closure. It also checks stale saves
before synchronization, refusals at the same instant, a missed broadcast and
a click on an obsolete card. For each method, online and offline, it counts
the transactions through acceptance or refusal and aborts each in turn in
separate runs. `two-tabs.test.ts` covers recovery
without Web Locks. `offline-start.test.ts` covers startup without an offline
event.
