---
status: accepted
---

# A Snapshot stores per-account balances and rates, not totals

Because the user can add any currency to the Display currency switch at any time, a month-end Snapshot freezes every Account balance and every Rate of that day rather than three pre-summed totals. Totals in any currency are derived later. Snapshots imported from the spreadsheet are marked `legacy` and hold totals only; they cannot be re-derived, and the UI must say so.

## The dollar is the unit, not a currency of the person (TASK-147, 2026-12-27)

Rates are quoted in dollars and the closed month's Planned monthly outgo is frozen in dollars, while the person may take the dollar off their own list. So the arithmetic never looks the dollar up on that list: `DOLLAR` is a constant of `packages/domain`, and `RateTable` converts to it whatever the registry holds. Taking the dollar off changes no figure of any month, and since only the reading was wrong, months closed before the fix read right with the stored rows untouched.

A plan that cannot be priced is `unconvertible.plan` of the month's result, apart from a month with no plan: the person reads «не посчитать» for the first and «плана не было» for the second.
