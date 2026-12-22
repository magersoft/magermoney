# Magermoney — Phase 5: Month close and savings history

Phase 5 answers the question the owner keeps the spreadsheet for: _how much
did I manage to set aside last month, after everything that came in and
everything that went out?_ Some months it is a plus, some a minus. The
owner closes each month by hand once the month's money has arrived, the
app freezes that moment, and a new **Итоги** segment shows the closed
months, the year so far and where the year is heading. Three years of the
spreadsheet's history come along as read-only months.

This phase drops three things the September interview had planned: the
Spend figure per Budget, the cron that drafted a Snapshot at month end,
and the import of monthly income since 2015. §1.2 lists what each one
replaces. The iPhone wrapper is not part of this phase.

## 1. Decisions

### 1.1 Made by the owner in the brainstorm (2026-12-05)

1. The month close exists to show how much was **Saved** in the month
   just ended, plus or minus.
2. Saved excludes Revaluation. Rate and crypto price movements are shown
   on their own line ("курсы и крипта") beside the change of capital,
   never counted as saving.
3. There is **no Spend**. Nothing is typed per Budget. The app works out
   the month's total Outflows and sets them against the plan (Planned
   monthly outgo: Expenses plus Budget limits). A comment on the month
   explains it. Budgets stay limits.
4. The owner's routine stays as it is: once all the money for the month
   has arrived (an advance and a salary, usually by the 10th of the next
   month), update every account balance, then write the month down.
5. **No cron.** The owner closes the month by hand, and the Snapshot is
   taken at that moment. Until then the app shows a live preview and
   stores nothing.
6. A closed month covers the time **between two closes**, not the
   calendar month: the change of capital and the Inflows are measured
   over the same span.
7. A close made in December is **November's** result. A month is named
   after the month just ended, not after the day it was closed.
8. Proposed while the brainstorm was running; the owner did not object:
   - A closed month can be retaken. A retake requires a comment.
   - Only Money on Accounts enters a close. Assets stay out, as they do in
     the spreadsheet's totals. A big purchase from savings shows as a big
     Outflow, and the comment explains it.
   - The spreadsheet's history is imported as legacy months. The first
     month closed in the app (the cut-over month) has no revaluation
     line, because the legacy row before it holds only totals.
   - Home shows a reminder to close the month. The planned-outgo tile
     gives way to "Saved in <month>". The close is two steps: balances,
     then the result. Итоги is the third segment of the Goals tab. A
     Budget shows only its limit. "Received" on Home converts each
     Inflow at the rate of the day it arrived.
9. Итоги, option 2 of three: a summary on top (saved since the start of
   the year, the monthly average, a year-end forecast), a bar per month
   (plus up, minus down), then the list of months with their comments.
   The yearly table and income since 2015 (option 3) are not wanted.
10. The yearly history's monthly income is **not imported**. Its yearly
    rates already were (`rates` kind of the import, phase 2).
11. The iPhone wrapper (Capacitor: Face ID, a widget, TestFlight) is a
    **separate phase** after this one, not part of phase 5.
12. Until phase 5 ships, the owner keeps writing months into the
    spreadsheet as before. The import then takes every month written
    there, and the first month closed in the app is the one after the
    last imported month. No month waits for the release, so the cut-over
    month is an ordinary length.
13. Months whose Saved includes rate moves are counted together with
    the rest, but marked. That covers every legacy month (the sheet's
    figure is the plain difference of totals) and the cut-over month.
    Their bars are hatched, and the summary carries a footnote counting
    them ("2 месяца — вместе с курсами, как в таблице"). Excluding them
    from the summary was considered and declined: the transition year's
    forecast would rest on one or two months.
14. How it is built, as recommended and accepted ("ok"): the Snapshot is
    taken by the server at close (§2, fork 1, option A); past rates come
    from a new rates-for-a-period request (fork 2, option A); legacy rows
    go into the Snapshot tables marked `legacy` (fork 3).

### 1.2 What these decisions change

| Was                                                                    | Where                                                                                  | Now                                                                                                  |
| ---------------------------------------------------------------------- | -------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------- |
| A cron drafts a Snapshot at month end; the user confirms or retakes it | decisions-log #10, #22; `CONTEXT.md` "Snapshot"; TASK-034 AC #3–#4                     | Taken by the server when the owner closes the month; nothing is stored before that (decisions 5, 14) |
| One Spend per Budget per month, entered at close                       | decisions-log #14; `CONTEXT.md` "Spend"; ADR 0002 consequences; `schema.dbml` `spends` | No Spend. Outflows are one figure per month, set against Planned monthly outgo (decision 3)          |
| `DELETE /budgets/{id}` gets 409 `budget_has_spends` in phase 5         | phase 3 spec, API › Budgets                                                            | `DELETE` stays unconditional: nothing refers to a Budget (§1.3)                                      |
| История по годам → monthly Inflows from a "Legacy" source              | decisions-log #23                                                                      | Not imported; the sheet stays an archive (decision 10)                                               |
| Capacitor wrapper "possible later"                                     | decisions-log #1                                                                       | A phase of its own after phase 5 (decision 11)                                                       |

ADR 0019 records the first two rows. `CONTEXT.md` changes with this spec
(§9).

### 1.3 Spend, Budget, Expense

- An **Expense** is a planned obligation with a known amount. A
  **Budget** is a planned limit for a variable category. Both describe
  intent, and their monthly sum is **Planned monthly outgo**.
- **Outflows** are what actually left: the month's Inflows minus Saved.
  It is one number for the whole month, never split by Budget or
  Expense. The close shows Outflows beside Planned monthly outgo and
  lets the comment say why they differ.
- **Spend** no longer exists, and nothing will ever refer to a Budget.
  Deleting a Budget stays unconditional. A closed month does not change
  when a Budget or an Expense is edited or deleted afterwards, because
  the close freezes the month's Planned monthly outgo along with the
  balances and rates (§4).

## 2. Approaches

Three forks in how this is built. The owner accepted the recommended
option in each (decision 14).

**Fork 1: who freezes the Snapshot.**

- **A (chosen): the server, when the owner presses "Close".** In one
  transaction it reads the latest Balance entry of every active Account,
  the rates for that day and the month's planned outgo, then writes the
  Snapshot. Until then the client draws the same figures with the same
  domain functions. Stale data on a phone cannot end up frozen.
- B: the client posts the balances and rates it holds. The API gets
  simpler, but a phone that has not refreshed for a while would freeze the
  wrong figures, and the API would have to re-check them all anyway.

**Fork 2: past rates for Inflows.**

- **A (chosen): a request for every rate in a period**, and a domain
  lookup "the rate on day D" with the same rule `GET /rates?date=`
  already applies. The `rates` table already keeps a row per day per
  connected currency.
- B: write each Inflow's rate into the Inflow when it is saved.
  `realised_rate_to_usd` exists, but it is in USD only. Converting into
  EUR or RUB still needs that currency's rate on the day, and older
  Inflows would have to be backfilled.

**Fork 3: legacy history.** There is one sensible way. Legacy rows are
Snapshots of kind `legacy` holding three totals, as `schema.dbml`
sketched in September. The import gains a `history` kind next to the
five it already has. A separate table was considered and dropped: it
would duplicate "one row per month" and split Итоги across two sources.

## 3. Domain (`packages/domain`)

Pure functions, no framework imports, 100 % coverage. Money stays decimal
(ADR 0001). Dates are `IsoDate`, and all arithmetic on them lives in
`calendar.ts`; any new helper (e.g. `addMonths`, `previousMonth`,
`compareMonths` on `YearMonth`) goes there with its own tests.

### Rate history

`RateHistory` is built from `Rate[]` rows covering a period.
`history.tableOn(date)` returns the `RateTable` for that day. Per base it
picks the newest row dated on or before `date`, and on the same date a
`manual` row beats an `api` one. That rule lives today in the API's
`pickLatest` (`apps/api/src/modules/rates/application/get-rates.ts`). It
moves into the domain as `pickRatesOn(rows, date)`, and `pickLatest`
calls it, so the rule exists once.

`inflowValue(inflow, history, display)` converts an Inflow:

- with `realisedRateToUsd`: amount × that rate, then into the display
  currency at the display currency's rate on `receivedOn`;
- without it: `history.tableOn(inflow.receivedOn)`.

An Inflow neither way can price is reported as unconvertible, the way
`totalCapital` reports Accounts.

`inflowsVsPlan` keeps "expected" at today's table (a plan is a plan) and
converts "received" with `inflowValue`. Its docblock no longer says
"historical conversion is phase 5".

### Snapshots and months

```
type Snapshot = ClosedSnapshot | LegacySnapshot

ClosedSnapshot  { id, month: YearMonth, kind: 'closed', takenOn: IsoDate,
                  balances: { accountId, amount: Money }[],
                  rates: Rate[]          // frozen, all dated takenOn
                  plannedOutgoUsd: Decimal | null,
                  comment: string | null }
LegacySnapshot  { id, month: YearMonth, kind: 'legacy',
                  takenOn: IsoDate | null  // known only for the last imported row (§7)
                  totals: Money[]        // USD, EUR, RUB as typed in the sheet
                  comment: string | null }
```

- `closableMonth(snapshots, today)` returns the month after the latest
  Snapshot, or the month before `today` when there are none. It returns
  nothing when that month is not over yet, i.e. when it is not earlier
  than `today`'s month. It never returns a month that already has a
  Snapshot, and never the current or a future month.
- `closeWindow(previous, takenOn, month)` gives the span whose Inflows
  belong to the month. It runs from the day after the previous
  Snapshot's `takenOn`, or from the first of `month` when the previous
  Snapshot has no `takenOn` or there is none, to `takenOn` inclusive.
  Spans of consecutive months neither overlap nor leave a gap. The last
  legacy row carries the day the owner wrote it down (§7). The sheet's
  row for a month is written after the 10th of the next one, so its
  capital already holds the payouts of those first days. Starting the
  first window on the first of the month would count them twice.
- `snapshotCapital(s, display)`. For `closed`: Σ balance converted with
  the Snapshot's own frozen rates. Accounts the frozen rates cannot price
  are listed, not counted as zero. For `legacy`: the total typed in the
  display currency when that currency is one of the three, otherwise
  "not convertible". ADR 0005 requires the screen to say so.

### Month result

`monthResult({ previous, current, inflows, history, display })` → one of:

| Previous → current             | Saved                                       | Revaluation                             | Inflows / Outflows                                                     | Plan                                   |
| ------------------------------ | ------------------------------------------- | --------------------------------------- | ---------------------------------------------------------------------- | -------------------------------------- |
| closed → closed                | Σ (bₙ − bₙ₋₁) at the current rates          | Σ bₙ₋₁ × (current rate − previous rate) | Inflows in the window at their days' rates; Outflows = Inflows − Saved | `plannedOutgoUsd` at the current rates |
| legacy → closed (the cut-over) | Δ capital (no split)                        | none, and the screen says why           | as above; Outflows include rate moves, and the screen says that too    | as above                               |
| legacy → legacy                | Δ of the typed totals                       | none                                    | none (option 2 shows none)                                             | none                                   |
| none → any                     | none: the first month is the starting point | none                                    | none                                                                   | none                                   |

Every result carries `includesRevaluation`. It is true for the two
middle rows of the table, where Saved is a plain capital change, and
false otherwise.

Identities the result obeys, in exact decimals:
`Saved + Revaluation = capitalₙ − capitalₙ₋₁` and
`Outflows = Inflows − Saved`. Accounts present in only one of the two
Snapshots count with a zero balance on the other side. An Account
archived with money still on it therefore shows that money as an
Outflow, and an Account opened during the month shows its money as Saved
(see Risks).

### Summary

`savingsSummary(results, latest)` covers the year of the latest
Snapshot's month:

- **so far this year**: Σ Saved of that year's months;
- **monthly average**: that sum over the months with a known Saved;
- **year-end forecast** ("по факту", as the sheet's analytics):
  capital at the latest Snapshot + average × the months left in that
  year. When the year is complete, the forecast equals the December
  capital;
- the bars: Saved per month of that year, empty slots for months not
  closed yet, each bar flagged when its month `includesRevaluation`;
- `withRevaluation`: how many of that year's months include rate moves
  (decision 13).

There is no average and no forecast while the year has no month with a
known Saved.

### Close reminder

`closeReminder({ closable, sources, inflows, today })` returns nothing
when no month is closable. Otherwise it returns either `{ month, state:
'waiting', pending }` or `{ month, state: 'ready' }`.

- `pending` lists the active Income sources that have a payout due
  between the 1st and the 10th of `today`'s month that has not arrived.
  The 10th is `CLOSE_PAYOUT_DAY`, the owner's habit.
- A payout dated _p_ counts as arrived when its source has an Inflow
  received from _p_ − 5 days to today that is not already matched to
  another payout. Pay sometimes lands a few days early.
- The reminder never blocks: the Close action is available whenever a
  month is closable.

### Properties (fast-check)

- `Saved + Revaluation` equals the capital change exactly. `Outflows =
Inflows − Saved` exactly.
- Same rates on both sides → Revaluation is zero. Same balances on both
  sides → Saved is zero.
- `closableMonth` is never the current or a future month, never a month
  that has a Snapshot, and is the month right after the latest one.
- Windows of consecutive closes never overlap and leave no gap.
- `history.tableOn(d)` agrees with `pickRatesOn(rows, d)` for every `d`,
  and a manual row beats an api row of the same day.
- The summary's "so far" equals the sum of its bars.
- `withRevaluation` equals the number of flagged bars, and a result is
  flagged exactly when its Revaluation is absent while its Saved is not.

## 4. Database

One migration (`20261205000027_snapshots.sql` or the next free
timestamp), hand-written SQL, through the `migration-reviewer` agent.
Every table carries `user_id` and RLS, plus `created_at` / `updated_at`
as everywhere.

```
create type snapshot_kind as enum ('closed', 'legacy');

snapshots
  id, user_id,
  month date not null  check (extract(day from month) = 1),
  kind snapshot_kind not null,
  taken_on date null,               -- closed: not null; legacy: the last imported row only
  planned_outgo_usd numeric null,   -- closed only; null when nothing was planned
  comment text null check (char_length(comment) <= 500)
  check (kind = 'legacy' or taken_on is not null)
  unique (user_id, month)

snapshot_balances
  snapshot_id uuid references snapshots(id) on delete cascade,
  user_id, account_id uuid references accounts(id),   -- no action: see below
  amount numeric not null, currency text not null
  primary key (snapshot_id, account_id)
  index (account_id)

snapshot_rates
  snapshot_id uuid references snapshots(id) on delete cascade,
  user_id, base text not null, value_in_usd numeric not null check (value_in_usd > 0)
  primary key (snapshot_id, base)

snapshot_totals                     -- legacy only
  snapshot_id uuid references snapshots(id) on delete cascade,
  user_id, currency text not null, amount numeric not null
  primary key (snapshot_id, currency)
```

- `snapshot_totals` replaces the `legacy_totals jsonb` of the sketch, so
  legacy amounts are `numeric` like every other amount (call made writing
  the spec).
- `snapshot_balances.account_id` is `on delete no action`, like the
  transfer keys since `20261201000025`. Deleting an Account that a closed
  month holds is refused, and the person archives it instead. The rule
  that already stops a delete for transfers and inflows grows a third
  reason.
- `schema.dbml` changes in the same migration task: the four tables
  above, `snapshot_kind`, no `spends`, and no "draft by cron" note.
- `apps/api/vercel.ts` is unchanged. Both cron slots stay with rates.

## 5. API (`apps/api`)

Module `snapshots`, laid out like `budgets`:
`application/{dto, list, close, retake, repository}`,
`infrastructure/{memory,pg}-snapshot-repository`, `http/routes.ts`. Use
cases return `Result`; HTTP mapping stays in `shared/errors`; every use
case filters by `userId` and takes the injected clock.

`SnapshotDto`: `id`, `month` (`YYYY-MM`), `kind`, `takenOn`,
`plannedOutgoUsd`, `comment`, `balances[]` (`accountId`, `amount`,
`currency`), `rates[]` (`base`, `valueInUsd`), `totals[]` (`currency`,
`amount`). One person has a few dozen Snapshots, so the list carries
everything and the client derives the rest (ADR 0003).

- `GET /snapshots`: all of them, by month.
- `POST /snapshots` `{ month, comment? }` with `Idempotency-Key` through
  `createOnce` (ADR 0007). Inside one `deps.uow`:
  1. the month must equal `closableMonth(…, clock.today())`, otherwise
     409 `month_not_closable`;
  2. read the latest Balance entry of every active Account (the same
     lateral join `pg-account-repository` uses);
  3. read the rates for today with `pickRatesOn`, and keep every base
     visible to the person, not only the Accounts' currencies, so a
     currency added to the display switch later can still be derived
     (ADR 0005);
  4. compute the month's Planned monthly outgo in USD with `monthPlan`
     over the person's Expenses and Budgets at those rates, with `today`
     set to the last day of the closed month (what was planned for it);
  5. insert the Snapshot and its rows.

  A parallel second close hits `unique (user_id, month)` and gets 409
  `month_already_closed`, not a 500.

- `POST /snapshots/{id}/retake` `{ comment }`, where the comment is
  required and non-empty. Allowed only for the latest Snapshot, only of
  kind `closed`, and only while today is in the same calendar month as
  its `taken_on`; otherwise 409 `snapshot_not_retakeable`. In one
  `deps.uow` it replaces the balances, rates and planned outgo, sets
  `taken_on` to today and replaces the comment. The retake screen opens
  with the current comment in the field, so the original note is kept
  unless the person rewrites it. There is one comment per month (call
  made writing the spec). It adds no row, so it needs no key (ADR 0007:
  only creates are keyed).
- `GET /rates/history?from&to`: every rate row in `[from, to]` visible
  to the person, plus, per `(base, source)`, the newest row before
  `from`, so the first day has a value. A span over 400 days is 400
  `range_too_long`.
- `DELETE /accounts/{id}`: 409 `account_in_snapshot` when a closed month
  holds the Account ("Archive the account instead: a closed month holds
  it").
- `budgets/application/budgets.ts:71`: the comment saying spends arrive
  in phase 5 is replaced by the reason `DELETE` is unconditional.
- Every new route is in OpenAPI through `packages/contracts`
  (`snapshot.ts`, `RateHistoryQuerySchema`).

## 6. Web (`apps/web`)

Follow `/vue-ddd-architecture`. Use `/frontend-design` before the first
line of any new screen's markup, `/humanize-text` for every string, and
`/impeccable` before handing off.

### Modules

- **`snapshots`** (data module): `infrastructure/snapshots-api.ts`, query
  keys, `useSnapshots`, `useCloseMonth`, `useRetake`, and two read-model
  composables over the domain functions. `useMonthResults()` reads
  Snapshots, Inflows, rate history, Expenses and Budgets through their
  barrels. `useClosePreview()` reads the live Accounts and today's
  rates. The module owns no screens.
- **`rates`** gains `useRateHistory(from, to)` and its API call. `from`
  is the earlier of the first of last month (Home's two tiles) and the
  start of the first closed window (Итоги). Legacy months need no rates.
- **`savings`** (screen module, no data) owns the screens below. They
  compose the Accounts' balance sheet with the `snapshots` data, which a
  data module may not do.

### Close (`/close`, new)

Two steps on one route. The bar title is "Закрыть ноябрь". The single
bar action is "Дальше" on step 1 and "Закрыть" on step 2.

1. **Balances.** Every active Account with its balance and how long ago
   it was updated, oldest first. A tap opens the existing record-balance
   sheet from `accounts`. That write is already parked offline (ADR
   0012), so this step works without a connection.
2. **Result.** The live preview: capital then and now, Saved, the "курсы
   и крипта" line, Inflows, Outflows beside the plan, and a comment field.
   Closing is online-only (ADR 0012). With no connection the action is
   disabled and a line says the close needs the network. The
   `Idempotency-Key` lives in the mutation's variables (ADR 0007).

A retake opens the same route with the Snapshot's id. The comment is
required, and the bar action reads "Переснять".

### Итоги (third segment of the Goals tab)

`SavingsPage` gains `results` beside `goals` and `assets`
(`/goals?tab=results`), and `nav.ts` lets the tab own `/close` and
`/results`.

- The summary: so far this year, the monthly average, the year-end
  forecast. The forecast line reads as an estimate, not a promise.
- Bars per month of that year: Saved up in the positive colour, down in
  the negative one. Empty slots stay for months not closed yet. A month
  whose Saved includes rate moves has a hatched bar, and the summary
  gets a footnote with their count while there are any. The hatching
  needs a text equivalent for screen readers and must not rely on
  colour alone. Follow `dataviz`.
- The list of months, newest first, grouped by year with each year's
  Saved in the group header: month, Saved ±, comment. Legacy months look
  the same and carry a small "из таблицы" mark.
- The bar action is "Закрыть <месяц>" while a month is closable, and
  nothing otherwise.

### A month (`/results/:month`, new)

The breakdown is the table in §3. The cut-over month says that the rates
line is missing and why. A legacy month shows its capital, Saved and
comment, and in a display currency other than USD/EUR/RUB says it cannot
be converted. For the latest month while it is still retakeable, the
bar action is "Переснять".

### Home (`dashboard`)

- **Close reminder** above the stats tiles, from `closeReminder`:
  "Ноябрь не закрыт · ждём: <sources>" or "Можно закрыть ноябрь". A tap
  goes to `/close`.
- **Second tile**: "Отложено в <месяц>" for the latest month with a
  known Saved, legacy included, compared with the month before, linking
  to Итоги. With no Snapshots at all it stays "План трат" as today. The
  planned outgo is still on the ring above it. The tile's docblock about
  "until Spend exists" goes.
- **"Поступило"** converts each Inflow at the rate of its day
  (`inflowValue`), for this month and last.

### Plan → Budgets

The zero placeholders go: `NOTHING_SPENT`, `budgets.spentOf`,
`budgets.spendNote` (ru and en). The ring switches from `progress` to
`breakdown` (limits by category, a mode `DonutChart` already has). The
rows show the limit without a bar. The segment's docblock no longer
promises Spends.

### Failure states

Every query's `isError` reaches a `RouteError`, as Home does. When rate
history does not arrive, "Received" and the month breakdown list the
Inflows they cannot price instead of showing a zero.

## 7. Import (`apps/api/scripts`)

A sixth kind, `history`:

- `--history <csv>` is the export of «История накоплений». It is one
  table starting in column A, with one header row: «Месяц/Год», «USD»,
  «EUR», «RUB», «Сохранено USD», «Сохранено EUR», «Сохранено RUB»,
  «Комментарий». The three «Сохранено» columns are differences the app
  derives, so they are not read.
- `--history-until YYYY-MM` is required with it and names the last month
  the owner has actually written down. Rows after it are never imported:
  the live row (linked to the current totals) and the forecast rows.
- `--history-taken-on YYYY-MM-DD` is required with it too: the day the
  owner wrote that last row. It becomes the last legacy Snapshot's
  `taken_on`, and the first month closed in the app counts its Inflows
  from the next day (§3). It must fall after the month it closes.
- `history-mapper.ts`, a pure mapper:
  - finds the block by its first header, «Месяц/Год»;
  - reads the month label, a Russian genitive month and a year (e.g.
    «июня 2023»), into a `YearMonth`;
  - reads «USD», «EUR», «RUB» with `parseRuNumber`, and «Комментарий»;
  - stops a row that cannot be read, listing every problem at once, as
    the other mappers do;
  - requires consecutive months.
- One transaction writes one `legacy` Snapshot and its three totals per
  month. Existing Snapshots for those months stop the run. `--force`
  replaces `legacy` Snapshots only and never touches a `closed` one.
- The tests use synthetic CSVs only, and the real export stays in the
  git-ignored `imports/`.

## 8. Testing

- Domain: Vitest + fast-check, the properties in §3, 100 % coverage.
- API: use-case tests on `memoryUnitOfWork`:
  - close refuses a non-closable month;
  - two closes of one month leave one Snapshot;
  - a retake after the month has turned is refused;
  - the planned outgo is frozen, so editing a Budget after the close
    changes nothing;
  - deleting an Account a Snapshot holds is refused;
  - every use case filters by `userId`, and no test reads the wall
    clock.
- Import: mapper tests on synthetic CSVs, covering the genitive month
  names, a live row past `--history-until` and a gap in the months.
- Web: component tests mount inside `AppShell`, or there is no bar title
  or action to assert on. One Playwright smoke on the preview: close a
  month and see it in Итоги.
- `money-invariants` before every commit touching amounts, dates,
  user-scoped queries or multi-table writes.

TDD throughout: the failing test first.

## 9. Delivery

The tasks, in dependency order. Each ends green, and each carries its own
TDD steps in the plan (`docs/superpowers/plans/2026-12-05-phase-5-month-close.md`).

1. Rate history: domain `RateHistory` and `pickRatesOn`,
   `GET /rates/history`, `useRateHistory`. Home "Поступило" switches to
   receipt-day rates.
2. Month model in the domain: Snapshot types, `closableMonth`,
   `closeWindow`, `snapshotCapital`, `monthResult`, `savingsSummary`,
   `closeReminder`. Pure functions, needs 1.
3. TASK-034, refined: the migration, `schema.dbml`, the `snapshots` API
   module (list, close, retake) and the Account delete guard. Needs 2.
4. Legacy import: the `history` kind of the CLI. Needs 3.
5. Close flow: the `snapshots` web module, `/close` in two steps, the
   retake and the reminder on Home. Needs 3.
6. Итоги: the segment, the month screen, and the "Отложено" tile on
   Home. Needs 5 (the `snapshots` web module). It closes the phase, so
   its walk through §11 also waits for 4 and 7.
7. Budgets without Spends: the ring, the rows, the copy and the API
   comment. Independent.

`CONTEXT.md` (Snapshot, Saved, Outflows, Savings analytics, Asset, and
Spend removed), ADR 0019 and the phase 5 section of
`docs/discovery/decisions-log.md` are written with this spec (TASK-030).

## 10. Screens that change

| Screen                    | Change                                                                                                              |
| ------------------------- | ------------------------------------------------------------------------------------------------------------------- |
| Главная                   | Close reminder above the tiles; the "План трат" tile becomes "Отложено в <месяц>"; "Поступило" at receipt-day rates |
| План → Бюджеты            | No zero placeholders: the ring shows limits by category, rows show the limit only, the "факт появится" note goes    |
| Цели (tab)                | Third segment Итоги: summary, bars, months                                                                          |
| Месяц (`/results/:month`) | New: the breakdown of one month                                                                                     |
| Закрытие (`/close`)       | New: balances, then the result and a comment                                                                        |
| Счета → удаление          | Refused for an Account a closed month holds; archive instead                                                        |

## 11. Definition of done

- The month after the last imported one can be closed in the app. Its
  result shows Saved, Inflows counted from the day after the last sheet
  row was written, and Outflows against the plan, and says why it has
  no rates line.
- A month after it shows Saved and Revaluation that add up to the
  capital change exactly.
- The legacy history, from the sheet's first month to the last one the
  owner wrote, is in Итоги with its comments. In a display currency other than USD/EUR/RUB those
  months say they cannot be converted.
- Home shows the reminder while a month is closable, and the "Отложено"
  tile once one is closed.
- Budgets show no zero placeholders.
- `bun run test`, `lint`, `typecheck`, `build` green; domain at 100 %.

## 12. Out of scope

- Any per-Budget or per-category actual spending.
- The yearly history's income since 2015, the yearly table, the median
  and the Saved / Inflows ratio (option 3 of Итоги).
- A forecast "by plan" next to the forecast by fact.
- The iPhone wrapper: Capacitor, Face ID, widgets, TestFlight (decision 11).
- A month-end cron of any kind.
- Closing several months at once, or reopening any month but the latest.

## 13. Risks

- **A late close skews a month.** Windows run between closes, so a close
  made weeks late gives one long month and, if the next close follows
  soon, one short one. The comment is the remedy. Merging months is out
  of scope.
- **Archiving with money left on the Account.** That money shows as an
  Outflow in the month of the archive. It is right by the arithmetic and
  surprising on screen, so the result screen names the archived Account
  when it happens.
- **Backdated Inflows.** An Inflow typed into a closed window later moves
  that month's Inflows and Outflows, but not its Saved, which is frozen.
  The figures are more accurate afterwards, but they do move.
- **Two kinds of Saved in one year.** Legacy months and the cut-over
  month include rate moves; later months do not. They are counted
  together and marked (decision 13), so a year with a falling rouble
  reads differently before and after the cut-over.
- **The cut-over month.** Its Saved includes the rate moves of the
  month, as the sheet's figures did. If the owner expects a rates line, the
  copy has to explain why there is none.
- **The forecast reads as a promise.** The same risk as Goals in phase 4:
  the copy carries it.
