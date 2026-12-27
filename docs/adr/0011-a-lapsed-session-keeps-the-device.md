# 0011 — A session that lapses keeps the device for its owner

Status: accepted · 2026-12-03 · TASK-075

## Context

Writes parked offline (ADR 0007–0009) and refused writes (ADR 0010) live only
on the device until they reach the server. The app cleared the whole client
cache on every `SIGNED_OUT` from the auth SDK. The SDK sends that same event,
with no session and no reason, for every end of a session: the person pressing
"Sign out", a refresh token the server no longer accepts after a long time
offline, a sign-out on another device, another tab signing out
(`test/auth-sign-out-events.test.ts` pins this for the SDK version in use). So
a session that ran out while the phone was offline deleted every write parked
on it, silently.

There was a second way to lose them. A write replayed as the session ended got
a 401 and went to the error state; the next one failed the owner check
(`ForeignWriteError`) because nobody was signed in. Neither was kept.

## Decision

Decided by the owner on 2026-12-03:

- **Only the person signing out clears the device.** `useSession().signOut()`
  clears the client caches and tells the other open tabs on the
  `magermoney:sign-out` channel (`auth/infrastructure/sign-out-channel.ts`);
  each of them clears its own. Any other `SIGNED_OUT` only clears who is
  signed in.
- **While nobody is signed in, writes wait.** `SessionMutationCache`
  (`shared/api/session-hold.ts`) holds every write while there is no session,
  the way a write waits for a connection. A 401 is retried like a network
  failure (`isSessionLost`), so a write that was on its way as the session
  ended pauses instead of failing. The API checks the token before any
  handler runs, so a 401 means nothing was written, and creates carry their
  Idempotency-Key (ADR 0007).
- **The cache belongs to one person.** `['offline', 'owner']` records whose it
  is. `claimCache` (`shared/api/cache-owner.ts`) runs once the persisted cache
  is back and again on every sign-in, synchronously:
  - the same person finds everything as it was, and their writes go out;
  - someone else gets nothing of the previous person's: cached answers,
    parked writes, the unsaved list and the pending ids are all removed before
    anything is shown or sent. What lives outside the query cache goes too
    (`forgetPreviousAccount`): the service worker's `api` bucket, which would
    otherwise answer a slow request with the previous person's accounts, and
    the remembered display currency;
  - a cache with no owner recorded (written before this change) loses its
    answers but keeps the writes and unsaved entries that name the person.
    `bindCacheToSession` (`app/session-cache.ts`) does this wiring, and the app
    mounts only after the restored cache has been claimed.
- **Signing out asks first when something would be lost.** If the person has
  writes on the device that never reached the server (still on their way, or
  refused and kept), the settings screen says how many and offers "Stay" as
  the default. With none, it signs out at once. If the device is already
  someone else's, nothing is signed out or cleared, and the tab goes over to
  them (ADR 0017).

Added during the work, not by the owner:

- A write refused after the session ended is kept for the owner it names; the
  next sign-in decides whether it stays. A write the cache no longer holds
  (the person signed out under it) is not brought back.
- A write held while nobody was signed in counts as unattended: the form that
  made it is gone by the time it is sent, so a refusal goes to the unsaved
  list.

## Considered options

- **Tell a lapse from a sign-out by the SDK event.** The SDK gives no way to,
  and its internals are not a contract.
- **Clear on lapse but copy the writes aside first.** A second store for the
  same writes, with its own restore and owner rules, for what the owner stamp
  already gives.
- **Keep writes across a lapse but never let another account sign in on the
  device until they are sent.** Locks a shared device behind someone else's
  connection.
- **Sign out without asking and warn afterwards.** The writes are gone by then.

## Consequences

- Only an explicit sign-out or another account signing in removes parked and
  refused writes, besides the cache age limit (`PERSIST_MAX_AGE`), which still
  drops a write left longer than that.
- A screen left open as the session lapses can save into a held write that
  waits until someone signs in. The app now sends the person to sign-in when
  the session lapses, and back afterwards, and only writes in the offline
  queue are held (ADR 0012, ADR 0015).
- Tabs share one IndexedDB copy, and the owner stamp is stored with the data it
  vouches for, so the two cannot drift apart. The last tab to write it no
  longer wins: ADR 0016 merges the tabs of one person, and lets another
  person's cache be replaced only by whoever is signed in on the device.
