---
status: accepted
---

# Balances are declared, not derived from transactions

The user records "account X now holds Y" (a Balance entry), never individual purchases. The current balance is the latest entry; earlier entries are kept as history. Transfers and Inflows are first-class operations that _produce_ Balance entries, but no balance is ever computed as a sum of transactions. This matches how the spreadsheet was used for years (rewrite the number) while keeping history, and deliberately rejects the YNAB-style ledger, which the owner would not maintain.

## Consequences

- Monthly spending is not itemised; it is the remainder of the capital change after Inflows and Revaluation, explained at month close by one Spend figure per Budget.
- A future itemised mode would sit on top of this model, not replace it.

Amended by ADR 0019 (2026-12-05): there are no Spends. Outflows stay the remainder of the capital change after Inflows and Revaluation, are not split by Budget, and are set against the month's Planned monthly outgo, frozen at the close.

Amended by ADR 0040 (2026-12-30): there are Spends, recorded by Budget on top of this model. A Spend explains money that has gone and may produce one Balance entry, like a Transfer or an Inflow. Balances are still declared, and none is computed as a sum of Spends.
