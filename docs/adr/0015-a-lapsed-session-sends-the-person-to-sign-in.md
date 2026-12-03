# 0015 — A lapsed session sends the person to sign-in

Status: accepted · 2026-12-03 · TASK-081

## Context

ADR 0011 made a lapsed session keep the device: writes made before the lapse,
or held as it happened, wait for their owner to sign in again. It left the
person where they were. With the connection up and a screen open, the app did
not leave it: queries went out without a session, and a form saved on it held
its write for a session nobody was asked for, with its button spinning.

The app learns of a lapse from the auth SDK alone. auth-js (2.116) reports
every end of a session as `SIGNED_OUT` with no reason: a refresh refused once
the access token has expired, a session the server no longer knows, another
tab signing out. A refresh refused while the access token is still valid keeps
the session until that token expires, and the API checks the token locally, so
it accepts it until then. A 401 from the API therefore follows the SDK's event
(the request went out with no token) or comes from a passing failure of the
auth server, when the session has not ended. It is not a second signal.

## Decision

Decided by the owner on 2026-12-03:

- **A lapse takes the person to sign-in at once.** The session store calls it
  a lapse when the person goes missing without signing out in this tab
  (`lapsed`, read off `user`, so a token read that finds the session gone
  counts as well as the SDK's event). `followSession` (`app/follow-session.ts`)
  replaces the open screen with sign-in, carrying it as `redirect`. A form
  open on it goes with it; its write is held (ADR 0011).
- **Sign-in says why, and what waits.** After a lapse the page reads "Sign in
  again. Your session ended…". Whenever writes wait on the device, lapse or
  cold start, it says how many and that they go once the person signs in to
  the same account. With none, it says nothing about them.
- **Signing in brings the person back.** The redirect rides through the e-mailed
  link and Google as before; a tab still on sign-in when the session arrives
  from another tab goes there too, and so does the guard for a signed-in
  person who reloads sign-in.

## Considered options

- **A dialog over the screen.** Signing in cannot happen inside it: the
  e-mailed link and Google both leave the page. It would be a step in front of
  the same sign-in screen.
- **A banner, with the screen still usable.** Writes would wait as they do
  offline, but every query on the screen would come back 401, and a form would
  spin until the person signed in, unless every form learned to treat a write
  held for a session as parked.
- **A 401 from the API as the signal.** It comes after the SDK's event or
  without a lapse at all (see Context).

## Consequences

- A half-typed form that was never saved is lost with its screen. A saved one
  is held and goes out after sign-in.
- The person's own sign-out is not a lapse: the settings screen goes to sign-in
  by itself, with no screen to come back to and no explanation.
- A sign-out in another tab reaches this one as an SDK event first, so for a
  moment it is a lapse; the `magermoney:sign-out` message takes it back.
- `useIsMutating` misses a cleared cache (`MutationCache.clear` announces each
  removal before it empties itself), so the count is taken once the cache has
  settled (`useParkedWrites`).
