# 0019 — A month is closed by hand, frozen by the server, and explained without Spends

Status: accepted · 2026-12-05 · TASK-030

Amended by ADR 0040 (2026-12-30): «No Spend» and the unconditional deletion of a
Budget no longer hold. The close by hand, one figure of Outflows for a month, the
comment and the retake stay.

## Context

The September interview planned the month close as two pieces. A Vercel
cron would draft a Snapshot at month end for the person to confirm
(decisions-log #10, #22). One Spend per Budget, typed at the close, would
explain where the month's money went (#14, ADR 0002's consequences).
Neither was built.

The phase 5 brainstorm found both a poor fit:

- The owner closes a month only once its money has arrived, usually after
  the 10th of the next month, and updates every balance first. A draft
  taken on the last day would freeze balances the owner has not yet
  updated.
- Vercel Hobby allows two crons, once a day each, and both fetch rates
  (`apps/api/vercel.ts`).
- The owner keeps no per-category record of what was spent. A Spend per
  Budget would be a number made up at the close.

## Decision

Decided by the owner on 2026-12-05:

- **The month is closed by hand.** Nothing is stored before the close. The
  close screen shows a live preview computed on the client (ADR 0003).
  When the person confirms, the API takes the Snapshot in one transaction:
  the latest Balance entry of every active Account, every rate visible
  that day (ADR 0005), and the closed month's Planned monthly outgo in
  USD. No cron is involved.
- **A month spans the time between two closes.** Its Inflows are the ones
  received after the previous close, up to and including the day of this
  one. After a legacy month the span starts on the first of the month. A
  close made in December is November's: the month is named after the
  month just ended.
- **No Spend.** Outflows (Inflows − Saved) are one figure per month, set
  against the frozen Planned monthly outgo. A comment on the month
  explains the difference.
- **Only Money on Accounts.** Assets never enter a Snapshot, so the closed
  months continue the spreadsheet's history, whose totals never held
  them either.
- **Retake, not reopen.** Only the latest closed month can be retaken,
  only within the calendar month of its close, and only with a comment.
  A retake replaces the frozen balances, rates and plan.

## Consequences

- ADR 0002's consequence "explained at month close by one Spend figure per
  Budget" no longer holds. Outflows are still the remainder of the capital
  change after Inflows and Revaluation, but nothing splits them.
- Deleting a Budget stays unconditional for good. The phase 3 spec's 409
  `budget_has_spends` will not exist.
- A closed month does not move when Expenses or Budgets are edited later:
  its plan was frozen at the close.
- Deleting an Account that a closed month holds is refused. The person
  archives it instead, as with Accounts that have Transfers or credited
  Inflows.
- The first month closed after the legacy history has no Revaluation
  line: the legacy row before it holds totals, not balances per Account.
- A month closed late is long, and the one after it is short. The comment
  is the remedy. Merging months is out of scope.

## Considered options

- **A cron drafting the Snapshot at month end, confirmed later** (the
  September plan): freezes balances before the owner has updated them,
  and needs a cron slot the plan does not have.
- **A Spend per Budget, typed at the close** (the September plan): asks
  for figures the owner does not track. It would produce a precise-looking
  number with nothing behind it.
- **The client posting the Snapshot it sees**: a phone that has not
  refreshed would freeze stale figures, and the API would have to re-read
  everything to check them anyway.
