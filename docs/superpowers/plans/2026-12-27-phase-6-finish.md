# Magermoney Phase 6: Finishing the PWA — Implementation Plan

**Goal** — An empty profile gets a useful first run. An imported book
opens directly. Either works in Russian and English, with optional device
privacy, and passes the release journeys on a built PWA.

Read the [specification](../specs/2026-12-27-phase-6-finish-design.md),
`AGENTS.md`, `CONTEXT.md`, decisions 20/21/24/26, ADR 0001–0019 and the
accepted design direction. The specification defines behaviour. The visual
workstream owns appearance and scene selection. No native wrapper here.

## How to take a task

Milestone **фаза 6** (`m-2`). Each row is one agent and one branch
`task-<number>` based on a revision containing the listed dependencies.
Numbers in the Needs column are TASK ids. Use the repository's installed
`./node_modules/.bin/backlog` (1.57.4 per lockfile). Check the task and
its acceptance criteria before starting. The task holds the current
implementation plan once picked up. Record evidence with that task.

- [ ] Read the affected modules and write a failing test that distinguishes
      the defect from working behaviour. Implement the smallest complete
      slice. Keep existing API and offline fixtures compatible. Commit in
      English at each verified step.
- [ ] Validate the slice in its own package, then check boundaries and
      types. Follow the project UI skills for new markup, motion and review.
      All new text ships in both locales with its feature. Test page titles
      and actions inside AppShell. Record command, revision, result and gaps.
- [ ] Keep changes behind the integration boundary until the whole behaviour
      works. In particular do not expose partial masking or enrol users in
      a lock that has no recovery. No interim revision is a release candidate.

Use synthetic data only. Keep imports, live services and the owner's checkout
untouched. Give each web/API pair dedicated ports and verify both origins.
Do not reset a shared stack, remove other users or log financial values,
addresses or credentials. Serialize full builds and browser runs across the
machine. No push, publication, migration or deployment under this plan.

## 1. Independent of visual direction

Start 107, 108, 109, 110 and 114 together subject to capacity. The existing
TASK-106 is separate, covers update safety and blocks 115. Do not duplicate
it or infer it is fixed from the presence of a test.

| Task     | Needs | Deliverable and first discriminating check                                                                                                   | Shared files to coordinate                                                  |
| -------- | ----- | -------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------- |
| TASK-107 | —     | First-use API (§2.1). Contrast a seeded profile, an archived Account and manual Rates alone. Race finish with check.                         | profiles/http/routes.ts, app.ts, contracts/src/profile.ts and index.ts      |
| TASK-108 | —     | Translation gates (§5). Remove the same referenced key in both dictionaries.                                                                 | test/locales.test.ts, test/i18n-plural.test.ts, app/i18n.ts, locales/*.json |
| TASK-109 | —     | Decimal and calendar formatting (§5). Prove precision beyond float range and date stability west of UTC.                                     | shared/{money,dates}/format.ts, MoneyText.vue, format-amount.ts             |
| TASK-110 | —     | Owner-scoped privacy state (§§3–4). Race a missed hide, a frozen tab and a new session. Publish the store interface for the next branches.   | shared/privacy, app/main.ts, app/session-cache.ts                           |
| TASK-111 | 110   | PIN (§4.2). Concurrent failures cannot evade the fixed 30-second pause after five errors.                                                    | shared/privacy, modules/device-lock/index.ts                                |
| TASK-112 | 111   | Passkey (§4.2). A reused assertion fails while offline PIN still works.                                                                      | device-lock/index.ts, web/package.json, bun.lock                            |
| TASK-113 | 111   | Forgot PIN (§4.2). Use the lapse path. Only a fresh same-owner sign-in for the intent clears the lock and preserves the queue.               | modules/auth, follow-session.ts, device-lock/index.ts                       |
| TASK-114 | —     | Safe fixtures and built-PWA matrix (§6). Wrong target fails before setup. A deliberately broken scenario leaves only its own cleanup to run. | playwright.config.ts, e2e/fixtures, existing specs, ci.yml, bun.lock        |
| TASK-115 | 106   | Private response isolation (§4.4). Simulate failed bucket deletion and a late A response after B takes over.                                 | vite.config.ts, main.ts, shared/cache/client-caches.ts                      |

112 and 113 can share the credential confirmation interface from 111.
Use a test double for the sibling method until 121 integrates them.
112 tests verification in isolation. Run the virtual authenticator once
in 128. For 113 test the existing guard, callback, session follower and
cache claim together. Cover cancellation followed by unrelated sign-in,
token refresh, cross-tab completion and an actual owner switch. Preserve
the normal ADR 0011 purge on a switch and the original owner's lock.
Land lockfile changes
one at a time and regenerate with the pinned toolchain.

## 2. Once the affected designs are accepted

This is an external gate, independent of Backlog's dependency flags.
Require the new shell and the affected surfaces on the working base.
For each scene identify its owning screen, input model, accessible
alternative, pause and disposal hooks. A missing scene must leave a usable
screen. No design-dependent task may assume that a canvas is decorative
without inspecting its inputs.

| Task     | Needs                   | Deliverable and first discriminating check                                                                             | Shared files to coordinate                                                                                |
| -------- | ----------------------- | ---------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------- |
| TASK-116 | 108, 109, 110           | Shared mask, reveal and title (§3). Hide mid-transition and inspect old nodes, names and inputs.                       | AccountApp.vue, DashboardPage.vue, SettingsPage.vue, document-title.ts, MoneyText.vue, amount-lockup      |
| TASK-117 | 116                     | Accounts, journal, Rates and Unsaved writes. Hide an open Inflow sheet and a refused write.                            | QuickActions.vue, InflowSheet.vue, accounts/transfers/rates/unsaved UI, quick-action                      |
| TASK-118 | 116                     | Dashboard and Plan. Vary hidden data without changing ordering, chart geometry or scene inputs.                        | DashboardPage.vue, plan/income/expenses/budgets UI except InflowSheet.vue                                 |
| TASK-119 | 116                     | Savings, Goals, Assets and Month close. Compare hidden ordinary and legacy results.                                    | savings/goals/assets UI, ResultsBars.vue, savings scenes                                                  |
| TASK-120 | 110, 115, 116           | Gate and lifecycle (§4.3–4.4). Freeze the unlocked app, replace the session and resume before the first private paint. | App.vue, AccountApp.vue, follow-session.ts, main.ts, session-store.ts, screen-focus.ts, document-title.ts |
| TASK-121 | 112, 113, 120           | Lock UI. Change PIN by passkey or reset via ordinary sign-in. Verify declining a new lock leaves it off.               | App.vue, SignInPage.vue, SettingsPage.vue, auth and device-lock barrels                                   |
| TASK-122 | 107, 120                | Wizard (§2). Run the import bypass before the empty path, then interrupt an acknowledged save.                         | AccountApp.vue, router.ts, SettingsPage.vue, form barrels, smoke and Month close specs                    |
| TASK-123 | 117, 118, 119, 121, 122 | RU/EN screen audit (§5). Start with offline errors, long labels and an open masked draft.                              | locales/*.json, interface-language.test.ts, affected screen text                                          |
| TASK-124 | 117, 118, 119, 121, 122 | Motion and scene lifecycle (§§3–5). Change reduced motion mid-run and lose the WebGL context.                          | motion/presets.ts, App.vue, affected screens and scene owners                                             |

117–120 can proceed together. 121 and 122 can proceed together after
their own prerequisites. Split Settings sections, route additions and
locale namespaces before writing. 121 reuses ordinary sign-in and 122
owns the setup return. If both need the same block, land 121 first and
rebase 122. Land 114's fixture edits before merging changes to existing e2e specs
in 122. The owner of a sheet handles all its launch points. 117 owns
InflowSheet, 118 owns its Income list. The wizard inherits the same form
guards. Recheck all masks after combining branches. Schedule 123 and 124
in parallel only for disjoint text and rendering edits, otherwise merge
123 first. Every UI branch shares the two locale files.

## 3. Release evidence

Write independent scenario files in parallel when their inputs are ready.
Reserve shared fixture edits with 114's owner. Run suites one at a time.
The last task checks one integrated revision. Use the existing phone-width
Chromium project for all journeys. Only 128 adds a WebKit smoke check for
masked amounts after an offline restart and PIN unlock.

| Task     | Needs                   | Journey in §6                                                                     | Shared files                                                         |
| -------- | ----------------------- | --------------------------------------------------------------------------------- | -------------------------------------------------------------------- |
| TASK-125 | 114, 122                | 1. Real test callback, skip, resume and existing records.                         | smoke.spec.ts, first-use.spec.ts, fixtures                           |
| TASK-126 | 114, 117, 118, 119, 122 | 2–3. Journal, plan, funding, valuation, close and retake.                         | journal.spec.ts, plan.spec.ts, month-close.spec.ts, fixtures         |
| TASK-127 | 114, 115, 120, 122      | 4. Replay, refusal, session switch and update across two builds.                  | offline.spec.ts, upgrade.spec.ts, fixtures, playwright.config.ts     |
| TASK-128 | 114, 123, 124           | 5–6. Mask, accessibility, localization, motion, lock and both PIN recovery paths. | privacy.spec.ts, device-lock.spec.ts, fixtures, playwright.config.ts |
| TASK-129 | 125, 126, 127, 128      | Compare the Playwright report with §6 by hand. Record gaps and the §7 checklist.  | this plan                                                            |

- [ ] Use `bun install --frozen-lockfile`, `bun run lint`,
      `bun run lint:boundaries-check`, `bun run typecheck`, `bun run test`
      and `bun run --filter @magermoney/api test:integration` on an isolated
      test configuration. Check actual suite counts and negative controls.
- [ ] Run `bun run build`, then with explicit isolated URLs and the built
      PWA run `bun run --filter @magermoney/web test:e2e`. Compare the
      executed project/scenario pairs with §6. Require fresh evidence
      for any change of candidate. Record missing hardware as a blocker.
- [ ] Review §7 item by item without touching production. Report readiness
      separately from shipment. Deployment is a later authorized operation.

## 4. Independent draft review

The reviewer compared the draft with the code and ADRs before task creation.
All five findings changed the spec. One proposed remedy would have changed
an accepted decision, so the existing rule is explicit instead.

| Finding                                                               | Disposition                                                                                                                                                  |
| --------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Redirect after lapse differs from a direct switch                     | Keep the ADR 0017 safe redirect after sign-in. Forcing Home there would change the accepted return path. A 401 alone is not lapse. Test both in 120 and 127. |
| Owner identity alone cannot detect another session for the same owner | Require session continuity across refresh and recheck on wake in 110 and 120.                                                                                |
| The shared API bucket can answer for the wrong owner                  | Exclude private reads and verify a delayed reply and failed cleanup in 115 and 127.                                                                          |
| Rates-only import and active wizard races                             | Count manual Rates in 107. A peer can dismiss only an idle invitation in 122.                                                                                |
| Upgrade evidence and phase completion                                 | Require the old-context refusal after the source tab closes in 127. Keep TASK-106 in the graph and separate release approval from readiness in 129.          |

## 5. Planning handoff, 2026-12-27

Evidence for the specification only. The release checklist remains open.
Source baseline `044b59f` was zero commits behind origin/main after fetch.

| Scope                  | Check                                                                                                                                                             | Result                                                                                                                                                        |
| ---------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| First use              | Search onboarding in apps, contracts and migrations. Run `node_modules/.bin/vitest run test/profiles.test.ts` in apps/api.                                        | Nullable output, no ordinary PATCH input or wizard route. 13 tests passed.                                                                                    |
| Translation and titles | Compare JSON leaves. Run `node_modules/.bin/vitest run test/{locales,i18n-plural,interface-language,document-title}.test.ts` in apps/web.                         | 1,133 leaves each. 16 tests passed.                                                                                                                           |
| Motion                 | Inspect preset consumers. Run `node_modules/.bin/vitest run test/motion-presets.test.ts` in packages/ui.                                                          | Existing reduced-transform behaviour. 30 tests passed.                                                                                                        |
| Privacy and deployment | Read App, AccountApp, Settings, formatters, session and cache wiring, Vite, Vercel and CI definitions, list e2e specs.                                            | Partial mask helper and two browser journeys. No end-to-end privacy verification, build, e2e, live configuration check or deployment in this planning change. |
| Review                 | Independent source and ADR review of the draft, followed by direct checks of ADR 0015/0017, session store, cache cleanup and import mapper.                       | Five dispositions in §4. No owner decision outstanding.                                                                                                       |
| Backlog                | Run the pinned CLI's `instructions overview`, `instructions task-creation`, `task list --milestone m-2 --json` and `doctor`. Compare each row with its task file. | 23 tasks, 69 criteria, 23 conflict lists. All 22 predecessors reachable from 129. No duplicate ids or cycles.                                                 |
