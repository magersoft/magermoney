# 0017 — Another account under an open screen gets a new app

Status: accepted · 2026-12-03 · TASK-086

## Context

A tab can learn that someone else is signed in on the device without ever
seeing nobody signed in. A phone wakes a tab it froze while A signed out and B
signed in elsewhere, and the auth SDK reports B's session; or the tab reads
B's token on its next request (ADR 0014). `claimCache` empties the cache of A
at once (ADR 0011), and ADR 0015 only handles a session that ends.

The open screen kept A anyway. `claimCache` removes A's queries, but a mounted
`useQuery` keeps the query it was built on and its last answer; the cache no
longer knows it, so neither a refocus nor `invalidateQueries` reaches it, and
it never fetches again. Components kept their own state too: a half-typed
form, an open sheet, the "+" sheet that lives across screens, A's face in the
corner. On B's screen, a write A left waiting showed its optimistic balance.

## Decision

Decided by the owner on 2026-12-03:

- **B gets B's home, in a new app.** `followSession` (`app/follow-session.ts`)
  treats a session that goes from one person straight to another as a switch.
  It sets `shown` (`SHOWN_ACCOUNT_KEY`) to nobody, waits for that to render,
  takes the tab home unless it is there already, and then sets `shown` to B.
  `App.vue` renders the signed-in app (`AccountApp.vue`) only while `shown`
  names someone, keyed on it, so the whole app goes and is built again:
  queries, drafts, sheets, the avatar, the "+" sheet. The key also covers a
  switch with no gap: a session that lapsed and came back as someone else
  before the tab reached sign-in.
- **A short toast says whose account it is now.** "Теперь здесь аккаунт
  {email}. Экран прежнего аккаунта закрыли." The screen changed without anyone
  touching it: B learns why, and A, back at the tab, learns it is no longer
  theirs.

Added during the work, not by the owner:

- **The previous app goes before the tab moves.** A form's "leave without
  saving?" guard is registered on the router while the form is open. Taking
  the app down first removes it, so B is never asked about A's draft.
- **The display currency belongs to the account's app.** `AccountApp` asks
  for it first, so its profile query lives as long as that account's app, and
  `useDisplayCurrency` lets the switch go when its owner goes. The next app
  reads the profile again. Before, after a switch the first screen to ask
  owned it and took the profile's subscription with it when it closed.
- **A write already on its way loses its callbacks.** `claimCache` drops A's
  writes, but one that was already sent comes back anyway, and what its screen
  meant to do with the answer sits in the write's own options: add the new
  row, or put the list back as it was before a refused edit. The claim clears
  those along with the write (`onSuccess`, `onError`, `onSettled`), so neither
  lands in B's cache. `onSettled` only invalidates today; it goes too, so that
  a settle step that writes cannot reach B later.
- **The switch says how many of A's writes went** (TASK-144). A's tab may have
  held writes that never reached the server, and the claim drops them
  (ADR 0011). A second toast gives the number, without amounts, and stays
  until it is closed, because the switch may happen with nobody looking.
  "May not have been saved": one of them could have been on its way. The next
  change of account or end of session takes the toast away: it tells its
  reader to sign in to the previous account, which by then may be their own.
- **"Sign out" in a tab that missed the switch is a switch too** (TASK-144).
  The provider would end the session the device holds, which is B's.
  `signOut()` compares its person with the device's first, and if they differ
  the tab goes to B's app and nobody is signed out.
- Not on a public screen, and not for the same person with a fresh token.
- **A sign-in after a lapse takes B home too** (TASK-121). The address carried
  through sign-in is a screen of A's. The auth callback compares its new
  session with the owner of the cache, read before the exchange, and a tab
  waiting on sign-in with the person it lapsed for. If they differ, the
  address is dropped. With no previous owner it is a plain deep link and is
  followed.

## Considered options

- **Reload the tab.** Nothing in memory could survive, including state nobody
  thought of. But the page flashes, offline it depends on the service worker,
  and the toast would have to survive the reload. Every per-account thing
  outside the app's tree is already registered for an account change
  (`onAccountChange`).
- **Rebuild the screen where it is.** Lists would show B's data, but a screen
  opened on one of A's ids (an account, a goal, a form) would show B "not
  found", and the address would keep A's id.
- **Reset A's queries in place instead of removing them** (`resetQueries`
  in `claimCache`). Mounted queries would refetch as B, but drafts, open
  sheets and the "+" sheet would keep A's input, and a form saved after that
  would write A's draft into B's account.

## Consequences

- Whatever is half-typed on the screen when the account changes is lost. It
  was A's, and B must not be able to save it.
- For a moment between the two apps nothing is shown.
- A write A sent just before the switch may still be saved, in A's account,
  under A's token. Nothing on screen tells either of them. That holds for general
  words too («not enough money», «could not be saved»): `useToast` gives a screen a
  toast that is silent once anybody but the person it was built for is signed in
  (`TOAST_AUDIENCE_KEY`, which `startRouting` provides).
- A sign-in tab that was reloaded no longer knows whose lapse opened it. If B
  signs in from another tab, that one still goes to A's address and shows B's
  data there, or "not found" for one of A's ids.
- Behind a device lock (ADR 0024) the toast waits until the new person opens it.
  Until then the screen does not say whose it is, and a toast raised under it
  would be over before anyone could read it.
