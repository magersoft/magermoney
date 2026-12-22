# Phase 5 execution ledger

Source: `docs/superpowers/plans/2026-12-05-phase-5-month-close.md` (spec `docs/superpowers/specs/2026-12-05-phase-5-month-close-design.md`, ADR 0019). Rulings made on the owner's behalf during execution, one section per backlog task, each with the cost accepted if the ruling turns out wrong.

## TASK-101

- The rows are `TransactionRow`, not `CategoryRow` with `spent` made optional (plan Task 22, step 2–4). `CategoryRow` exists to set an amount against a limit; with no spends it has nothing left to do, and a plain row already carries an emoji, a name and an amount. `CategoryRow` stays in `packages/ui` unused: removing a design-system component is outside this task. Cost if wrong: a later task re-points the rows at a reworked `CategoryRow`.
- The ring keeps `DonutChart`'s legend, and picking a chip only singles its slice out in the ring. Expenses and the account screen also narrow a list on a pick, but a budget slice is already one row, so narrowing would leave a list of one. Cost if wrong: one `computed` filter over `model.active`.
- The ring runs largest limit first (a tie goes by name), as the Expenses ring does; the rows stay alphabetical, as they were. Cost if wrong: one sort.
- The ring has no caption. The only line it had was "Потрачено 0 из …", and the total is already in its centre.
- `budgets.over` ("Лимит превышен") went with the two keys the plan names. Nothing can pass a limit without spends, so nothing renders it. `budgets.byCategory` ("Лимиты по категориям") was added as the legend's accessible name, next to `expenses.byCategory`.
- The rows' `Motion` used `tag="li"`, which motion-v does not read (its prop is `as`), so each row rendered as `<div tag="li">` inside the `<ul>`. Fixed here because the rows were rewritten anyway; `GoalsSegment` and `AssetsSegment` have the same bug and are left to their own task.
