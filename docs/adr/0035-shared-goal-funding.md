# 0035 — Goals share accounts and can follow the plan

Status: accepted · 2026-12-29 · TASK-190 · extends 0008 and 0031

## One allocation

Order active goals by sort_order then id. A new goal goes last. Moving a goal
to the front changes its order alone. Each goal first counts all its exclusive
accounts, then visits shared accounts by id. In the account currency it takes
at most its shortfall at today's rates, rounded down to the currency scale.
The last claimant gets the entire remainder, including a debt. Subtract each
take before moving on. An unknown target or missing conversion leaves a split
unknown where it would affect another goal. Archived accounts retain their
links and contribute nothing. Removing or archiving a goal releases only its
own links. All remaining shares are recalculated.

A null goals.target_rule means a fixed target_amount. Otherwise this JSON
rule supplies a positive month count times the active plan's regular expenses
and budgets, or a percentage of twelve monthly net payments from one active
source. Round once in the target currency. A source id survives deletion as a
reference to missing data. The old positive target_amount is a compatibility
snapshot for old readers only. Missing data, including rates, gets an
explanation, never that snapshot. For live or shared goals only current
funding decides achievement. Keep historical stamps for fixed single use.

## Storage and concurrent writes

Backfill goal_accounts (user_id, account_id, goal_id) from accounts.goal_id.
Owner-scoped foreign keys cascade on deletion. RLS applies. Retain goal_id
as the legacy slot. A trigger mirrors changes of that slot alone. Versioned
account edits replace the seen set of goalIds and touch the account row
(xmin), preserving a retained legacy slot. A queued goalId edit can remove
only that slot. Only backfilled links and links inserted by the trigger
are legacy_only. Replaying a legacy selection of an existing modern link
does not give the old client the right to remove it.
New creates send sharedWith even for free accounts (an
empty map) and leave that slot alone. A create from an old client still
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
priority for relief, pace, required savings and deadline outlook. A missing
balance prevents a complete observation. Hiding amounts hides calculations,
shares and derived conclusions too. Capital, the plan and journal balances
themselves stay independent of goals.
