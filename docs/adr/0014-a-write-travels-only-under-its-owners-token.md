# 0014 — A write travels only under its owner's token

Status: accepted · 2026-12-03 · TASK-079

## Context

A parked write names the account that made it (`ownerId`), and `assertOwner`
compared that with the person the tab believed was signed in: the session
store's `user`, which the tab learns from the auth SDK's events. The token
the API client sends is read separately, from the browser storage every tab
on the device shares.

The two can disagree. A phone freezes a tab in the background. In another
tab A signs out (or A's session lapses) and B signs in. The frozen tab still
believes in A. When it wakes and the connection is back, TanStack resumes the
parked writes before the SDK's event reaches the tab. A's write passed the
owner check and went out with B's token, so A's amounts landed in B's
journal. With nobody signed in on the device it went out with no token at
all, got a 401 three times and failed instead of waiting.

## Decision

Added during the work, not by the owner, within the rules of ADR 0011:

- **The token sent is the token checked.** Every request goes as someone.
  A registered write names its owner (`sendAs(client, ownerId)`,
  `shared/api/client.ts`). Any other request, whether a read or a screen's
  own write, goes as the person the tab followed when the request was made.
  The client reads the token, takes its subject from the JWT and sends the
  request only if the subject is that person. It sends that same token, with
  nothing awaited in between. Otherwise it fails with
  `OwnerNotSignedInError` and nothing leaves the device. A registered write
  with no token at all is refused the same way. A request that names no
  owner and finds no token goes without one, as before: it cannot carry
  anyone else's account, and offline its network failure is what shows the
  screen as offline. A request made while the tab followed nobody is not
  checked. The client only reads the JWT: the API checks its signature. The
  token and its claims are never logged.
- **A write whose owner is not signed in waits, like a lost session.**
  `isSessionLost` counts `OwnerNotSignedInError` as it counts a 401, so the
  retry policy keeps the write and the session hold
  (`SessionMutationCache`) pauses it.
- **Reading the token is how a tab learns who is signed in on the device.**
  `getAccessToken` hands the session it read to the session store
  (`follow`), which takes it when it names someone else, or nobody. The tab
  no longer waits for the SDK's event to find out, so ADR 0011 applies at
  once: someone else's session runs `claimCache` and removes A's writes and
  cache, and an empty one holds the writes until A is back. An empty answer
  that comes with an error (a token that could not be refreshed, usually
  offline) is not taken: the session is still on the device. Agreed with the
  coordinator, since the auth module is shared with TASK-081: only
  `getAccessToken` and `follow` changed.
- **A write the cache dropped never runs again.** `claimCache` and sign-out
  can drop a write while it is still retrying. Run again, it would fail
  under the next person, and its `onError` would put the previous person's
  snapshot into the new person's cache. `SessionMutationCache.canRun`
  refuses it, so it stays paused and is let go.

## Considered options

- **Check every request against the tab's user only.** It would need no
  change to the writes, but a registered write's owner is checked earlier,
  in `mutationFn`, and the tab's user can change in between. Its guarantee
  would rest on there being no `await` between the two checks. The owner the
  write names is what it is checked against instead.
- **Leave the catch-up to the SDK's events.** The write then waits only as
  long as its three retries take. If the event comes later, the write fails
  into the unsaved list instead of waiting.
- **Hold every write once a token turns out to be someone else's.** A
  second record of who is signed in, outside the auth module, with no clear
  moment to release it when the device goes back to the same person.

## Consequences

- A screen's own write refused this way is not retried: like any write
  that is not in the offline queue, it fails there and then and its form
  says so (ADR 0012).
- A stale tab's read fails with `OwnerNotSignedInError` instead of going
  out under the new person's token. By then reading the token has moved the
  tab to that person and `claimCache` has emptied the cache, and whatever is
  fetched next goes as them.
- A token that could not be refreshed keeps the tab on its person. A write
  sent then is retried as for a lost session. If the token is still missing
  after the retries, the write is kept in the unsaved list (ADR 0010), as the
  401 it used to get was.
