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
- An Inflow shown in its own currency is its own amount, even with a recorded USD rate (plan Task 2). The spec's formula goes through dollars, so 1000 RUB with a recorded rate would come back as something other than 1000 RUB. A USD receipt is its own dollars: its recorded rate is read as 1. Cost if wrong: one branch in `inflowValue`.
- Plan Tasks 2 and 4 are one commit. `inflowsVsPlan` now needs `history`, and its only caller is `buildDashboard`, so a domain-only commit would leave the web typecheck red. Tasks 1 and 3 have commits of their own.
- Home asks for the rates from the first day of last month to the last day of this month, not to today as Task 4 step 3 says. That is the window the Inflows are already asked for, and its key stays the same all month, so the answer saved on the device still serves a later day offline. Cost if wrong: one argument.
- A history that failed, or that waits for a connection with nothing saved, counts as an empty one: Home stays up and names every receipt under the income tile instead of going blank or counting them as zero (spec §6). Only the first answer on its way holds the screen back, as the rates do.
- The note under the income tile names last month's unpriced receipts too, because the tile's change is measured against that month. Last month's sources are not repeated: the plan side of that month is not shown. The note's wording («Эти суммы не вошли в итог») already covers both months, so no new copy.
- The new `DashboardPage` tests mount the page alone, as the rest of that file does, not inside `AppShell` as Task 4 step 1 says. They assert neither a bar title nor a bar action, which is what `AppShell` is needed for (AGENTS.md).

## TASK-098

- `closeWindow` takes `(previous, month, takenOn)`, the order in the plan's Shared interfaces. The spec writes `closeWindow(previous, takenOn, month)`; the plan's order is the one TASK-034, 099 and 100 are written against. Cost if wrong: swapping two arguments at each call.
- Sums of converted amounts keep every digit. `Money.add` rounds each step to 40 significant digits, so a large balance plus a small one could lose the small one's tail, and "Saved + Revaluation = capital change" would miss by a digit far right of the point. Each balance is converted once with `RateTable.convert`, as everywhere else, and the converted values are then added in a `Decimal` clone with a precision of 1000 that never divides (`src/exact.ts`, internal, not exported). `snapshotCapital` sums this way too, so its totals and the month result's lines are made of the same digits. Cost if wrong: none for the screens, which round to the currency's scale anyway.
- `snapshotCapital` of a closed Snapshot is `total: null` with an empty `unconvertible` when the frozen rates do not hold the display currency, or the registry does not know it. The failure is the display currency's, not any Account's, so no Account is named. An Account whose own currency the frozen rates lack is listed and left out, as `totalCapital` does. Cost if wrong: listing every Account instead, one line.
