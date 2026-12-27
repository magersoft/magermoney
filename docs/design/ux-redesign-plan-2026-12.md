# December 2026 UX audit — redesign work order

Backlog milestone **редизайн** (`m-3`). The source is the table in
`git show a95a1cc:docs/design/ux-audit-2026-12.md`. This is a fixed
reference to the audit, independent of the demo utility. Each row below
names the sole owner of its findings. Existing assignments cover 28 of
the 66 findings. The other 38 belong to eleven new branches.

## Existing assignments

| Owner            | Findings                                                                                       | Boundary                                                                                          |
| ---------------- | ---------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------- |
| TASK-109         | C-2, N-5, A-8, X-1, X-2, P-1, P-3, A-6, G-4                                                    | Amounts, dates, rate precision, repeated values and valuation row actions                         |
| design-direction | H-1, H-2, H-3, H-4, H-5, H-6, H-7, H-8, H-9, H-10, A-3, A-4, A-5, A-7, C-1, C-3, C-4, X-4, X-5 | Home, Account detail, Month close and tokens. The prototype owns these changes through acceptance |

Coordinator decisions supersede the open questions in the audit.

- H-3. Mark a Rate stale once it is two days old. Test just below and at
  the threshold and a much older Rate. Keep the actual date and a way to
  open Rates. A network outage is a different condition.
- C-3. Display the actual number of days beside the unchanged monthly plan.
  Compare 30-day and 45-day intervals with the same plan. Do not prorate
  the frozen Planned monthly outgo.
- ADR 0019. Keep a single Outflows figure. Quick entry never creates an
  itemised purchase. Expenses are recurring obligations and Budgets are
  monthly limits.

## New assignments

TASK-131 can start immediately. **All other rows require acceptance of
`design-direction`** and the relevant examples integrated on their base.
This external prerequisite has no existing Backlog id. Record the decision
and accepted revision in TASK-132, the first design-dependent task. Being
shown as ready by the CLI alone cannot substitute for acceptance. Each
remaining screen depends on TASK-132 directly or through its header or
sheet. One agent and branch per row. The detailed checks, original finding
numbers and contested files live in each task.

| Task     | Findings                          | Direct dependencies | Scope                                                        |
| -------- | --------------------------------- | ------------------- | ------------------------------------------------------------ |
| TASK-131 | S-1, S-2, S-4, S-5, S-6, G-3, N-1 | —                   | Load failure, retry, loading, assets total and first Account |
| TASK-132 | X-3                               | TASK-131            | Shared form controls and entry conventions                   |
| TASK-133 | N-2, N-6, X-7                     | TASK-132            | Phone title, action and Back                                 |
| TASK-134 | S-3                               | TASK-132, TASK-115  | Network and cache age in the shell                           |
| TASK-135 | N-3, N-4                          | TASK-133            | Connected and Reporting currencies                           |
| TASK-136 | A-1, A-2, A-9, X-6                | TASK-132, TASK-116  | Provider list and two-pane Accounts                          |
| TASK-137 | Q-1, Q-2, Q-3, Q-6, Q-8, Q-9      | TASK-132, TASK-116  | Four quick forms and a balance-first entry                   |
| TASK-138 | Q-4, Q-5, Q-7                     | TASK-137            | Suggested values, feedback and undo                          |
| TASK-139 | P-2, P-5, Q-10                    | TASK-132, TASK-116  | Plan density, Budget entry and one Add per segment           |
| TASK-140 | G-1, G-2, Q-11, P-4               | TASK-132, TASK-116  | Goal timing, funding and safe detail actions                 |
| TASK-141 | C-5, C-6, C-7, C-8                | TASK-132, TASK-116  | Results navigation, year and month comparison                |

## Integration with phase 6

The order below also covers file conflicts outside the new milestone.
It leaves the existing [phase 6 tasks](../superpowers/plans/2026-12-27-phase-6-finish.md)
with their current owners. Merge each prerequisite before deriving the
dependent branch. Do not rebuild accepted prototype screens.

1. Run 131 alongside the prototype and independent phase 6 work. Port
   its retry, loading and empty-state tests when integrating the new
   Dashboard, Account detail and close screen. Preserve the existing
   RouteError and query refresh logic.
2. After acceptance and 131, finish 132. Then run 133 and 134 in parallel
   if 115 is in. Keep 133 in AppHeader and 134 in the shell notice area.
   Follow 133 with 135. Land the shell changes before 116 touches
   AccountApp and Settings. If 115 is still pending, let 116 go first,
   then integrate 134 before 120. Keep 120's gate outside private notices.
   Run 121 after 120 and after the settings header is stable.
3. After 116 use its masking and reveal controls from the first edit.
   Parallel branches are 136, 137, 139, 140 and 141. Follow 137 with 138.
   Reserve the wide container for 136 and the Results table for 141.
   139 owns Add in SavingsPage and the segment lists, 141 owns the
   Results title there, 140 owns cards, forms and detail. Merge 139
   before 141 if they touch the same block. Keep locale changes in
   separate namespaces and reconcile both dictionaries at each merge.
4. Then 117 checks Accounts and journal after 136 and 138. 118 checks
   Home and Plan after 138, 139 and the Results link in 141. 119 checks
   Savings after 139, 140 and 141. These are privacy passes on the
   integrated screens. InflowSheet stays with 117. Integrate 122 after
   120 and the currency, Account, Budget and Goal forms are ready. Reuse
   those forms and the first-account path from 131.
5. Run 123 and 124 after the above surfaces are integrated. Separate
   language fixes from motion changes on shared screens. Verify offline
   reopening in 127 and privacy in 128. Apply the phase 6 release checklist
   to one revision.

## Evidence per branch

- Write a failing regression test first. Reproduce the task's checks with
  synthetic data, including the specified failure and empty states.
  Use AppShell for page titles and actions. Validate both locales and
  themes at 320 and 390 CSS pixels and relevant wide views at 1440.
- Record command, tested revision, actual result and gaps. Separate
  browser observations from user research. When a check asks what a
  person understood, report the observed interaction or leave the human
  check open. Do not infer it from a passing component test.
- Respect the existing ownership and offline rules, preserve the
  distinction between stored and confirmed writes, and avoid amounts
  in diagnostics. The tasks do not depend on the audit branch's demo helper.
  No deployment or real data is needed for these checks.
