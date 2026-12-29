# 0035 — Goals share accounts and can follow the plan

Status: accepted · 2026-12-29 · TASK-190 · extends 0008 and 0031

## One allocation

Order active goals by sort_order then id. A new goal goes last. Moving a goal
to the front changes its order alone. Each goal first counts all its exclusive
accounts. It then uses shared accounts in ascending order of competition:
first those for which it is the last claimant, then those whose next claimant
ranks lowest. Break ties by account id. In the account currency it takes
at most its shortfall at today's rates, rounded down to the currency scale.
The last claimant gets the entire remainder, including a debt. Subtract each
take before moving on. If rounding leaves less than a single account unit
to save, the goal is reached. Never add the missing fraction to the funded amount
or report it as surplus. Cards, details and forecasts share this test.
The server has no rate table. It stamps only fixed, exclusive goals covered
by balances in their own currency, using the same shortfall test without
a split allowance. An unknown target or missing conversion leaves a split
unknown where it would affect another goal. Archived accounts retain their
links and contribute nothing. Removing or archiving a goal releases only its
own links. All remaining shares are recalculated.

A null goals.target_rule means a fixed target_amount. Otherwise this JSON
rule supplies a positive month count times the active plan's regular expenses
and budgets, or a percentage of twelve monthly net payments from one active
personal source (ADR 0034). Annualise expenses and budgets before prorating
for the requested number of months. Round once in the target currency. A source id survives deletion as a
reference to missing data. The old positive target_amount is a compatibility
snapshot for old readers only. Missing data, including rates, gets an
explanation, never that snapshot. For live or shared goals only current
funding decides achievement. Keep historical stamps for fixed single use.

## Storage and concurrent writes

Backfill goal_accounts (user_id, account_id, goal_id) from accounts.goal_id.
Owner-scoped foreign keys cascade on deletion. RLS applies. Retain goal_id
as a projection of the highest priority active link. Versioned account edits
replace the seen set of goalIds and touch the account row (xmin) after
writing links. A priority change locks accounts first and refreshes the
projection on affected shared accounts. A trigger projects the first link
and accepts old writes. A queued goalId edit can remove only a legacy link. Only backfilled links and links inserted by the trigger
are legacy_only. Replaying a legacy selection of an existing modern link
does not give the old client the right to remove it.
New creates send sharedWith even for free accounts (an
empty map) and write the full set of links. A create from an old client still
uses the legacy slot. Lock accounts in id order before currencies and goals. Creation
on occupied accounts requires explicit confirmation of the links previewed.
Goal formula, amount and currency are one answer under ADR 0031. Priority
edits use the goal version. No journal entry is made and no balance moves.
Keep the existing retry, offline and conflict paths of each record.

## Readers

Account and goal DTOs, repositories, create/link/release, achievement stamps,
archive and deletion, optimistic cache updates and conflict checks share this
model. Onboarding, account details, the goal form and linking sheet, goal list,
cards, detail, deletion question and totals must use the same membership and
target. Replay the allocation at each month end at today's rates, rules and
priority for relief, pace, required savings and deadline outlook. Follow
dependencies only towards higher priority claimants. Missing balances
on accounts exclusive to later goals cannot erase earlier history. Hiding amounts hides calculations,
shares and derived conclusions too. Capital, the plan and journal balances
themselves stay independent of goals.

## Release and rollback

Apply the additive migration first, then deploy the API and finally the web.
The new API requires both the table and the rule column. An older API can
ignore new fields. The new web warns if a write returns no requested formula
or the server did not confirm a second link. A metadata edit leaves an
unavailable rule alone. After a membership conflict the second press
confirms the refreshed split.

On rollback keep the schema. An older client sees the entire balance on
the first goal only and the last stored numeric target. It cannot show
shares or recalculate a formula. Its unlink cannot delete modern links.
Restore the new API before enabling the new UI again.
