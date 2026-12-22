# Phase 5 execution ledger

Source: `docs/superpowers/plans/2026-12-05-phase-5-month-close.md` (spec `docs/superpowers/specs/2026-12-05-phase-5-month-close-design.md`, ADR 0019). Rulings made on the owner's behalf during execution, one section per backlog task, each with the cost accepted if the ruling turns out wrong.

## TASK-101

- The rows are `TransactionRow`, not `CategoryRow` with `spent` made optional (plan Task 22, step 2–4). `CategoryRow` exists to set an amount against a limit; with no spends it has nothing left to do, and a plain row already carries an emoji, a name and an amount. `CategoryRow` stays in `packages/ui` unused: removing a design-system component is outside this task. Cost if wrong: a later task re-points the rows at a reworked `CategoryRow`.
- The ring keeps `DonutChart`'s legend, and picking a chip only singles its slice out in the ring. Expenses and the account screen also narrow a list on a pick, but a budget slice is already one row, so narrowing would leave a list of one. Cost if wrong: one `computed` filter over `model.active`.
- The ring runs largest limit first (a tie goes by name), as the Expenses ring does; the rows stay alphabetical, as they were. Cost if wrong: one sort.
- The ring has no caption. The only line it had was "Потрачено 0 из …", and the total is already in its centre.
- `budgets.over` ("Лимит превышен") went with the two keys the plan names. Nothing can pass a limit without spends, so nothing renders it. `budgets.byCategory` ("Лимиты по категориям") was added as the legend's accessible name, next to `expenses.byCategory`.
- The rows' `Motion` used `tag="li"`, which motion-v does not read (its prop is `as`), so each row rendered as `<div tag="li">` inside the `<ul>`. Fixed here because the rows were rewritten anyway; `GoalsSegment` and `AssetsSegment` have the same bug and are left to their own task.

## TASK-097

- `RateHistory` keeps its rows as given rather than sorted by date (plan Task 1, step 4). `pickRatesOn` is one pass that does not depend on order, so a sort would buy nothing. Cost if wrong: one sort in the constructor.
- `GET /rates/history` counts both ends of the period: 400 days is allowed, 401 is `range_too_long`. The spec says only "a span over 400 days". Cost if wrong: a one-day shift of the limit.
- `GET /rates/history` answers oldest first, then by currency and source. The spec fixes the rows, not their order; a fixed order makes the answer the same from the memory and the pg repository. Cost if wrong: none, the client picks a day's rate with `pickRatesOn`, which ignores order.
- `range_too_long` got a message key in both locales (the plan's rule for every new error code), though no screen can ask for more than the two months Home needs.
- The pg integration test for `history` writes only manual rows of two throwaway users, in a describe of its own, on days in 1990. The database is shared during phase 5, and an api row is everyone's: a stray one would become somebody's rate. The file's existing `beforeEach` creates a user per test, so the new test lives outside that describe.
