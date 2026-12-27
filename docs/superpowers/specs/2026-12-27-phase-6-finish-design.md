# Magermoney — Phase 6: First use, privacy and release readiness

Someone opening an empty book should know where to begin. Someone opening
years of imported history should go straight to it. Either person should be
able to check the plan in public without showing what they have saved.

## 1. Decisions and starting point

The owner chose a wizard after first login, a device lock and a separate
amount switch, masked cards, Russian by default and English throughout
([decisions 20, 21, 24 and 26](../../discovery/decisions-log.md)).
This phase finishes the PWA. Capacitor, TestFlight, visual direction and
scene design have their own work. The defaults and protocols below are
engineering decisions for this phase. They do not imply release approval.
Decision 26 still requires a separately authorized deployment before
calling the phase shipped.

### What ships in the source at 044b59f

- Migration `20260911000001_profiles.sql` already has nullable
  `onboarding_completed_at`. The profile repository can write it and
  `ProfileDtoSchema` exposes it. `UpdateProfileInputSchema` omits it.
  The web router has no wizard and the import path in `scripts/import/run.ts`
  supplies no completion signal.
- Both dictionaries have 1,133 leaves. Web `test/locales.test.ts` checks
  compilation and equal key sets. `app/i18n.ts` has Russian plural rules,
  remembered language, EN fallback and document language. Settings and
  `useProfileLanguage` already apply the profile choice. Parity alone
  misses a key absent on both sides or Russian prose under an English key.
- Web `shared/money/format.ts` has a local hide option. It can leave the
  sign. `modules/rates/ui/MoneyText.vue` does not request it. Both that
  formatter and UI `amount-lockup/format-amount.ts` have Number conversions.
  The app root, account shell and Settings have no general privacy gate.
  The Account detail already masks cardLast4. The query persister uses
  IndexedDB and Vite config includes an API response cache.
- `packages/ui/src/motion/presets.ts` handles reduced transforms and keeps
  fades. Dashboard and ResultsBars already use presets. App mounts
  MotionConfig, the global Toaster and an AccountApp keyed by owner.
  Screen titles feed the browser tab through `shared/layout/document-title.ts`.
- Web e2e has smoke and Month close. Both seed a session. Playwright has
  one phone-sized desktop Chromium project. CI runs e2e conditionally on
  PR previews with E2E_ENABLED. This is insufficient release evidence.

## 2. First use

### 2.1 Who sees the invitation

Use the existing session and cache claim first (ADR 0011, 0014–0017).
Public sign-in and callback stay public. Resolve §4 before private content,
then §3 before any amounts. A fresh signed-in Home entry, including a cold
start, is the automatic entry point. Honour a safe internal deep link first
and defer the check to the first ordinary Home visit. After a direct account
switch, discard the previous destination and start at the new owner's Home.
Never interrupt a form or a return from session lapse with a late answer.

Add authenticated `POST /me/onboarding` in profiles, with a discriminated
action `check` or `finish`. POST avoids stale GET answers from the API
service-worker cache and allows first-use acknowledgement. Return
`{state: 'offer' | 'done', onboardingCompletedAt: string | null}` with an ISO
instant exactly for done. No-store, no persisted eligibility, no arbitrary
timestamp or owner input. Hono, contracts, OpenAPI, Result, RLS and owner
filters apply (ADR 0004). Within one unit of work lock the caller's profile
by id. A non-null timestamp always wins. Otherwise:

| Action or evidence                                  | Result                                         |
| --------------------------------------------------- | ---------------------------------------------- |
| Finish, including explicit skip of the whole wizard | Stamp server time once and return done         |
| Check with any owned financial record               | Same, even if the last record is later removed |
| Check with none                                     | Offer, leave null                              |

Evidence includes any Account (even archived), Balance entry, Transfer,
Income source (even ended), Inflow, Expense, custom Expense category,
Budget, Goal, Asset, user-owned manual Rate or Snapshot (legacy alone
suffices). Test a Rates-only import separately. Include children
through their parent. Ignore profile defaults, connected currencies, shared
Rates, catalogue and system seeds. Test fresh-user triggers. No backfill,
import change or migration required. Retries and two tabs keep the first
instant. Invalidate the profile after a stamp. A stale null never authorizes
the wizard. Suppress automatic entry while the owner has parked or Unsaved
writes, since those can be the only copy of their work.

Use online-only writes (ADR 0012). On unknown status, offline, timeout
(4 seconds) or service failure, let Home work with available data. Retry on
next Home entry with connectivity. No late takeover. Keep login handling
for 401. A 401 alone never establishes lapse (ADR 0015). Discard results
from another session, destination or generation.
Recheck on a resumed invitation before showing it again. A finish in
another tab dismisses an idle invitation. After the first interaction
the run is active. Neither a peer's check after a save nor its finish
interrupts an active run. Reconcile saved entities on focus without
replacing a dirty draft.

### 2.2 One step at a time

Compose the existing currency settings and entity forms through public
module entries. Keep the wizard in the signed-in shell, with progress,
one page action, Back, a whole-wizard skip and a keyboard path. Keep the
Unsaved notice. Make the language choice available from the first step.

1. Choose connected currencies from the catalogue. Keep one to five
   Reporting currencies and one default Display currency among them.
   Continue with current defaults or save valid changes before advancing.
   Respect currencies in use and missing Rates (ADR 0006).
2. Add an Account with its Provider, kind, currency and optional opening
   Balance entry, or continue without one. Show saved Accounts and offer
   another. No balance inferred from receipts (ADR 0002). A card takes only
   its last four digits.
3. Add an Income source with the existing active period, gross, deductions,
   primary and Pay schedule rules. Explain irregular income and allow skip.
   Nothing here credits an Account.
4. Offer Goal and Budget independently. Show eligible funding Accounts and
   the path back to add one. Keep the one-Goal-per-Account rule. A Budget
   is a monthly limit. No itemised spending or automatic close (ADR 0019).
5. Finish returns to Home with fresh queries. Explicit whole-wizard skip
   does the same from any step. Both wait for acknowledgement. On failure
   offer retry or leave for Home without claiming completion.

Back (including browser Back within the flow) revisits the previous step.
Back at the first step exits to Home without stamping and suppresses a
repeat in that session. Confirm before discarding dirty input. Cancel from
a child returns to its step. Use a validated internal return context, never
a user-supplied external destination. Keep saved rows on every exit. Show
them on revisit with an edit path. Never submit twice on Back, double tap
or network retry. Reuse normal validation, idempotency keys and write
policies (ADR 0007–0013). Start creates online. A permitted write parked
mid-save remains pending, never presented as confirmed. Reconcile before
offering another submission of the same draft.

Keep the active step in memory for the current run. A successful save
does not interrupt that run. On reload apply §2.1 afresh. With no data,
restart at currencies using saved settings. After any financial save go
to Home. Settings always offers a deliberate revisit from step one, even
after skip or import, without clearing the stamp. Offline, explain that
setup needs a connection. No private draft in URLs or browser storage.

## 3. Hide amounts

Off initially. A labelled toggle beside Home's capital and the same setting
in Settings share one preference per origin, browser profile and owner.
Leave the single page action free. Remember it locally across reload,
release, lapse and sign-out, outside the query cache. Read before render.
On unreadable state default to hidden and explain a failed save. A hide
takes effect immediately in all live tabs of that owner, including open
sheets. A reveal takes an explicit action in each tab already open, so a
second screen stays safe. New tabs follow the last saved preference.
Reconcile missed hides on resume with a persisted hide generation.
Never broadcast monetary values.

| Surface                                                                                                                   | Hidden presentation                                                                                                                                                                                                          |
| ------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Lists, details, previews, histories, quick actions, wizard, Unsaved writes, validation, confirmations, notices and toasts | One constant mask regardless of length, zero or sign. Keep currency codes. No original, converted, per-day, delta, fee, valuation, limit, Rate value, percentage or amount-derived status                                    |
| Charts, sparklines, progress, rings and data-driven WebGL                                                                 | Replace the whole figure with a neutral labelled placeholder. Remove axes, legends with values, sizes, colours, direction, hover targets and fallback data. Use a stable non-monetary order for otherwise amount-ranked rows |
| Accessible output and transient content                                                                                   | Localized hidden-value label. No value in accessible names, live regions, titles, SVG, hidden text, input values, data attributes, outgoing transitions, copy actions or portal remnants                                     |
| Tab, history and page title                                                                                               | Generic localized route name plus app name. Ignore dynamic names and stale titles. No amounts in URLs in any mode                                                                                                            |
| Notes and comments                                                                                                        | Conceal free prose since it may contain amounts. Names, Providers and categories remain visible. Warn that names are user text and can reveal information                                                                    |

Also visible are navigation, dates, currency choices, counts, record kinds,
sync state and masked card suffixes. Never accept or render a full card
number in a card field, even when revealed. Hide is a presentation choice,
not a scrubber for arbitrary labels, old screenshots, clipboard history or
stored records.

Block value-bearing form fields and actions that commit financial changes,
including retry, delete and close, behind an explicit reveal. A prompt
can reveal for this tab only until the next lock, reload or manual hide,
without changing the saved preference. Cancel leaves it hidden. Preserve
an open draft only in component memory behind a neutral replacement.
Hiding never cancels a submitted write. Restore focus to a safe control.
Keep the Unsaved count and navigation available. A hidden scene receives
no financial model. Stop its loop, clear its framebuffer and dispose of
resources before a replacement paints. The same applies on lock and owner
change. Test stale asynchronous scene loads and lost WebGL contexts.

## 4. Device lock

### 4.1 Promise and limits

Opt in under Settings for this owner in this browser on this origin.
Protect against a passer-by opening the PWA on a borrowed unlocked phone
or returning to an unattended tab. This local screen check does not
encrypt IndexedDB, service-worker caches or the session, authorize API
calls, or replace Supabase sign-in. Someone with browser profile access,
developer tools, injected script, extensions or control over the OS can
read or change local data or remove the check. Clearing site data removes
the lock and can destroy offline writes. No guarantee about OS previews
or screenshots. Explain this before enrolment and in recovery. Browser
and installed PWA may use separate storage. Synced passkeys may exist
elsewhere. Each installation still opts in separately.

### 4.2 Credentials and recovery

- Require a six-digit PIN twice as the offline fallback. Allow leading
  zeroes. Never persist or log the PIN. Store a versioned salted verifier
  in an owner-scoped IndexedDB record separate from query persistence.
  Use Web Crypto PBKDF2-HMAC-SHA256 with a fresh random salt of at least
  16 bytes and at least 600,000 iterations. A short PIN remains guessable
  offline. After every five failures impose a shared 30-second cooldown.
  Persist attempts and deadline atomically across tabs and reloads.
  A successful unlock resets
  them. No automatic deletion. Passkey and recovery remain available.
- Optionally enrol a WebAuthn passkey after verifying the PIN. Require a
  secure context and user verification. Use an opaque random user handle
  and non-sensitive label. Store credential id, handle, RP id, algorithm
  and public key locally. Verify registration and a test assertion before
  enabling. Use a maintained verifier with standard cryptography. Each
  ceremony gets a new random single-use challenge bound to purpose, tab,
  owner and lock revision. Check type, challenge, exact origin, RP ID hash,
  user presence and verification, enrolled credential, handle if returned
  and assertion signature. Reject cross-origin ceremonies. Cancel, mismatch,
  unsupported hardware or offline provider leaves PIN available. No server
  sign-in via this credential.
- Change PIN, replace/remove passkey or turn off lock only after a fresh
  successful check of an existing method. Commit changes atomically.
  Removing the local binding may leave the authenticator's own copy.
- A fresh passkey check lets the owner change a forgotten PIN without
  signing in again. Keep the passkey and the current lock until the new
  PIN is saved.

**Forgot PIN through ordinary sign-in**

1. Offer this path online. Explain that signing in again discards unsent
   typing. Show what is waiting and warn that choosing a different account
   clears the previous owner's local queue (ADR 0011). Allow cancellation
   before leaving. Someone with access to the owner's sign-in methods on
   the phone can also use this path.
2. Record a local reset intent for this owner, current session identity
   and lock revision. Use the same loss-of-session path as a lapse, with
   the safe redirect and waiting count (ADR 0015). The old session must
   stop being current before navigation, otherwise the signed-in route
   guard sends the person straight back. Never call the application's
   destructive `useSession().signOut()`, announce explicit sign-out or
   clear caches. If the transition fails, cancel the intent and stay locked.
3. Use ordinary Google or magic-link sign-in and the existing callback.
   Only a successful new session for the same owner from a sign-in begun
   for that intent counts, including completion in another tab. Consume
   the intent once with the matching lock revision. Remove the old PIN
   and local passkey binding, revoke grants and offer to enable a new
   lock. Declining leaves it off. Keep the amount preference. A failed
   storage update leaves the old lock in place.
4. Discard the intent on cancellation, abandoned or failed sign-in,
   owner change or a new binding. A later unrelated sign-in cannot
   complete it. Ignore an existing session, refresh, rehydration, replay
   or stale tab event. Without a matching intent, ordinary reauthentication
   still requires the enrolled lock. Never store a token in the intent.

During the gap only registered writes wait. Preserve prompt saves, pending
ids and Unsaved writes. Same-owner sign-in resumes the existing queue
under its owner's token, using normal tab arbitration (ADR 0012–0014,
0016, 0018). A different account follows the usual cache claim and app
replacement (§4.4, ADR 0011, 0017). It cannot reset the original lock.

Design references: [WebAuthn verification](https://www.w3.org/TR/webauthn-3/#sctn-rp-operations),
[OWASP browser storage](https://cheatsheetseries.owasp.org/cheatsheets/HTML5_Security_Cheat_Sheet.html#indexeddb)
and [verifier costs](https://cheatsheetseries.owasp.org/cheatsheets/Password_Storage_Cheat_Sheet.html#pbkdf2).

### 4.3 When the screen closes

1. Cold open, reload, new window or tab, new authenticated session and
   owner change start closed if enrolled. Unknown or corrupt lock state
   fails closed with retry and recovery. No sensitive first frame. A known
   absent binding means off. Never persist an unlocked flag.
   Bind grants to the owner and the provider session identity, stable
   across token refresh. Re-read it before resume. A new session for the
   same owner invalidates the grant even if a frozen tab missed sign-out.
   If continuity cannot be proven, require verification again.
2. Lock this tab after five minutes without trusted interaction or one
   minute continuously hidden, whichever comes first. Cover immediately on
   hidden/pagehide. Check elapsed time, session, persisted revision and
   mask before uncovering on visibility, focus, pageshow (including
   back-forward cache) or wake. Timers alone miss frozen tabs. Programmatic
   events, refresh and background sync never extend the window.
3. Lock now in Settings closes every same-owner tab. Persist a monotonic
   generation before notifying peers. Enrolment, recovery and credential
   changes invalidate other grants. Each tab must verify for itself.
   Reject late results after lock, identity change or cancellation.
   A disabled lock leaves no grant or verifier. Reconcile from storage on
   resume even when a broadcast was missed.
4. While locked only the localized gate, unlock and recovery are reachable
   on private routes. Use the app name for the tab. Exclude old content
   from rendering, focus, assistive output, teleports and toasts. Do not
   wait for a transition. Preserve a same-owner dirty draft only in memory
   during a warm lock. Resume its route and focus after verification.
   A reload loses unsent typing. Release temporary reveals. Keep the
   saved mask. Suppress old notifications and defer the new-owner toast
   until their own content is allowed.

### 4.4 Session and offline queue take precedence

Keep session listeners, cache claim, prompt saves and tab arbitration
running under the gate. A lock neither signs out nor pauses eligible
replay. A locked tab with a valid session may still sync. ADR 0018's
visibility and open-form rules still govern who sends. An offline unlock
can show only previously cached answers under a still recognized session.
Otherwise show offline unavailability or sign-in. No new network authority.

Exclude private API reads from the shared service-worker response cache.
Use only the claimed query cache for private offline answers. Best-effort
bucket deletion cannot isolate a late response. Exercise a failed deletion,
a delayed response for A after B signs in and B's offline reopen. Do not
let an older controlling worker serve private answers during the upgrade.

A lapse goes straight to public sign-in with safe redirect and waiting
count (ADR 0015). Drop grants and drafts, keep the binding, parked writes,
pending ids and Unsaved writes. Same-owner sign-in restores routing behind
the gate. A different owner gets a fresh keyed app after the normal cache
purge (ADR 0011, 0017). Preserve ADR 0017's distinction. A direct switch
goes Home. After lapse through sign-in the safe redirect can still lead
the next owner to the same route, with only their data or a missing-record
state. Never apply the previous owner's lock, drafts, mask or late results.
Explicit sign-out retains the existing loss warning
and cross-tab cleanup. It clears grants and financial caches, keeps only
the separate local privacy preferences and credential binding for next
time. Protect these records from release busters and query-cache expiry.

## 5. Both languages and motion

- Keep RU on a new browser, remembered locale before profile, profile once
  known, EN fallback and reactive html lang. Include auth, lock, recovery,
  wizard, offline errors, Unsaved writes, charts, scene alternatives,
  keyboard hints, title and status announcements. Map provider failures
  to localized safe messages. Leave people's own data intact.
- Extend the existing compilation and leaf parity tests with non-empty
  messages, placeholder parity, literal key coverage and enumerated
  dynamic families. Fail on missing lookups before fallback in exercised
  flows. Delete one EN key, then the same key on both sides in a fixture.
  Both must fail. Review English meaning on actual screens.
- Exercise counts 0, 1, 2, 5, 11–14, 21 and 22 with RU one/few/many
  and EN singular/plural, including explicit zero messages. Render dates
  as ru-RU numeric or en-US medium. IsoDate never shifts a day across
  zones. Instants use local time. Arithmetic stays in domain/calendar.ts.
- Grouping, separator and spoken currency follow locale. Keep unambiguous
  codes and fiat/crypto scales. Preserve decimal strings through formatting,
  including large values, small fractions and negatives. Round only by
  domain rules (ADR 0001). Test language changes with an open draft and
  a masked amount. They change neither stored values nor Display currency.
- Follow the accepted design for motion. With reduced motion, avoid
  displacement, stagger delays and autonomous scene motion. Observe
  preference changes live. No counting through intermediate balances.
  Navigation, focus and submission work without animation callbacks or
  WebGL. Stop background rendering and clean up on unmount. Test ordinary,
  reduced, interrupted and unavailable rendering paths.

## 6. Required release journeys

Run on a built PWA against isolated synthetic accounts. Use a run-specific
prefix, delete only ids created by that run in finally, and keep credentials,
addresses and amounts out of logs, traces and artifacts. Check the actual
API origin. Missing prerequisites, skipped cases, a flaky retry or an empty
selection cannot qualify a release. Run the journeys once in Chromium
at phone width, including keyboard and tabs. Add one WebKit smoke check
for masked amounts after offline restart and PIN unlock. Record installed-PWA
checks for real passkeys, app switching and offline PIN on a target phone.
Virtual authenticators cover automation, not hardware compatibility.

1. Follow a fresh test magic link through the real callback and safe redirect.
   Reject a bad callback. Complete setup and reopen. Exercise back, skip,
   Settings revisit, mid-flow reload and double-submit. Existing data with
   null timestamp and a legacy-only import both bypass the wizard.
2. Record and correct a Balance entry, transfer across currencies, credit
   an Inflow, verify latest-entry restrictions, switch Display currency
   and check missing Rates. Verify the journal and Dashboard after reload.
3. Save Expense and Budget, link a Goal, add an Asset, verify plan and
   capital. Close the prior month manually, see Home and Results, retake
   with comment and check legacy limitations. No Asset in the Snapshot.
4. Reopen offline, park a registered write and reject an online-only one.
   Reconnect across two tabs. Prove one effect and one owner. Force a
   refusal, recover the Unsaved write, lapse and return, switch owner and
   cancel a destructive sign-out. Upgrade while replay is in flight and
   check a draft and prior-release queue (TASK-106, ADR 0008–0018).
   Separately close the original tab and restore the transferred write.
   A refusal must never restore the old release's optimistic snapshot.
5. Toggle privacy mid-sheet and mid-transition in both languages. Inspect
   document, accessible tree, tab, graphics and scene inputs before and
   after reload. Test reduced motion, keyboard navigation and unavailable
   WebGL. Check localized counts, dates and exact amounts when visible.
6. Enrol PIN and passkey. Exercise valid and refused assertions, PIN
   replacement by passkey and reset through ordinary sign-in. Verify the
   same owner's queue and optional re-enrolment. Cancellation, wrong owner
   and an old session leave the lock intact. Check offline PIN, both time
   boundaries, manual lock, frozen peer, session loss, account replacement and a missed
   broadcast. Assert no private frame or stale toast while gated.

## 7. Release checklist only

No deployment, migration, backup or production access is authorized here.

- [ ] Record reviewed commit, resolved TASK-106, passing lint, boundaries,
      typecheck, unit, integration, build, §6 matrix and manual evidence.
      Check previous web/API revisions and an accountable rollback owner.
- [ ] Verify separate Vercel web and API roots against both `vercel.ts`
      files. Web needs commit SHA, SPA fallback, fresh sw.js and matching
      release buster. API needs build:vercel, function rewrite and both
      protected Rates schedules. No Month close job.
- [ ] Check web VITE_API_URL, VITE_SUPABASE_URL, VITE_SUPABASE_ANON_KEY.
      Check API DATABASE_URL, SUPABASE_URL for JWKS and/or configured
      SUPABASE_JWT_SECRET fallback, CRON_SECRET, CORS_ORIGINS,
      ALLOW_VERCEL_PREVIEWS and fiat/crypto provider URL overrides.
      Keep preview and production isolated, service credentials server-side
      and out of client builds. Verify HTTPS origin, RP id, Auth redirect
      allowlist and the ordinary Google and magic-link callback.
- [ ] Compare migration history and pending SQL, RLS and ownership tests,
      old-client compatibility, release cache and stored queue fixtures.
      Require a dated backup with verified scope, access and a successful
      restore rehearsal on an isolated target before changes. Include
      Auth identity mapping. A database backup excludes device-only writes.
- [ ] For an authorized release only, order compatible schema additions,
      API then web. Check auth, health, Rates freshness, cold and updated
      PWA, unlock, queued writes and redacted error monitoring. Stop on
      privacy, replay or data-integrity regression.
- [ ] Roll back to a known compatible web/API pair with a fresh build id.
      Check cached clients and both queue formats. Never revert to a client
      that ignores an enrolled lock or mask. If no safe predecessor exists,
      hold private UI closed and roll forward a fix. Keep additive schema.
      Prefer corrective migrations. Restore only with separate approval,
      reconciliation of intervening writes and a verified recovery point.
