# Magermoney Phase 5: Month close and savings history — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The owner closes each month by hand, once its money has
arrived. The server freezes the balances, the rates and the month's plan.
An Итоги segment shows how much was Saved each month, how much so far
this year, and where the year is heading, with the spreadsheet's history
imported as legacy months.

**Architecture:**

- Pure read models in `packages/domain`:
  - rate history and receipt-day conversion;
  - Snapshot types with the closable month and the close window;
  - the month result, the yearly summary and the close reminder.
- One new Hono module, `snapshots`: list, close and retake. Close and
  retake each write in one `deps.uow`, and close is keyed by
  `Idempotency-Key`.
- One new route in `rates`, `GET /rates/history`.
- A `history` kind for the import CLI.
- In the web app: a new `snapshots` data module; the screen module
  `savings` gains the Итоги segment, the month screen and the close
  flow; `dashboard` gains the reminder and the "Отложено" tile.

**Tech Stack:** bun 1.3, Node 24, Turborepo 2, TypeScript 5, Vue 3.5,
vue-router 5, vue-i18n 11, @tanstack/vue-query 5, Tailwind 4, motion-v 2,
Hono 4 + @hono/zod-openapi 1, zod 4, decimal.js 10, neverthrow 8,
postgres 3, Vitest, fast-check 4, Playwright.

**Spec:** `docs/superpowers/specs/2026-12-05-phase-5-month-close-design.md`
(read it first, §1 decisions included). Vocabulary: `CONTEXT.md` (Month
close, Snapshot, Saved, Revaluation, Outflows, Savings analytics).
Decisions: ADR 0001–0019, especially 0002, 0003, 0005, 0007 (idempotency
keys), 0012 (online-only writes) and 0019 (this phase). Decisions log:
`docs/discovery/decisions-log.md` § Phase 5. Agent guide: `AGENTS.md`.

## Global Constraints

- Money is `numeric` in Postgres, `DecimalString` in JSON, `Money`/`Decimal` in code. Never `number` for an amount (ADR 0001); a `number` appears only where a chart needs floats to draw.
- Calendar dates are `IsoDate`; months are `YearMonth`; "today" comes from `Clock.today()` (API) or `todayIso()` (web), both UTC. All date and month arithmetic lives in `packages/domain/src/calendar.ts`.
- Every user table has `user_id` and RLS (`user_id = auth.uid()`); every use case and every SQL statement filters by `userId`.
- Multi-table writes go through `deps.uow(async (repos) => …)`. Close and retake each are one transaction (spec §5).
- Every create takes an optional `Idempotency-Key` through `createOnce` (ADR 0007). Retake adds no row and takes no key.
- A conflict that a unique key detects is written `on conflict do nothing … returning`, and the use case maps the empty result to a typed error. Never catch 23505: a caught error aborts the surrounding transaction (`pg-valuation-repository.ts`).
- Every aggregate reports what it could not price (`unconvertible`) beside its total, never a silent zero.
- Assets never enter a Snapshot or a month result (spec decision 8).
- No Spend anywhere: no table, no DTO, no copy (ADR 0019).
- The close is online-only: its mutation is not registered for the offline queue (ADR 0012). The record-balance write it reuses stays parked offline as today.
- Domain errors are typed classes; use cases return `Result`; HTTP mapping lives only in `apps/api/src/shared/errors/http.ts`; every new error code gets a message key in `apps/web/src/shared/api/error-messages.ts` and in both locales.
- Logs, task notes and commit messages never contain amounts, emails or tokens. Tests and fixtures use synthetic data only; the real sheet export stays in the git-ignored `imports/`.
- UI copy only through i18n keys in `apps/web/src/locales/ru.json` and `en.json` (same keys in both), written with `/humanize-text:humanize-text`. RU is the default.
- New screens or components: `/frontend-design` before markup, `/impeccable` after, motion only via `packages/ui/src/motion` presets and `/animate`. Touch targets `min-h-11` under `pointer-coarse:`. Charts follow the `dataviz` skill.
- Web modules follow `/vue-ddd-architecture`. A data module (`snapshots`) owns no screens; `savings` and `dashboard` compose. Routed screens are exported from the barrel via `routeComponent`. A test asserting a bar title or action mounts the screen inside `AppShell`.
- TDD: the failing test first. When the first RED is "module not found", scaffold the exported surface and run RED again so every test fails on an assertion. `packages/domain` keeps 100 % coverage.
- Verification goes through turbo with a filter, e.g. `bunx turbo run test --filter=@magermoney/domain`. Before each commit: `bun run lint && bun run typecheck && bun run test`. A task that touches `apps/web/src` also runs `bunx turbo run build --filter=@magermoney/web`.
- Every task that changes what a screen shows renders it in a browser before it is done. Use the worktree's own Orca browser or a private Playwright, never a shared MCP browser, at 360 px and at 1280 px, in light and dark, with screenshots read.
- `money-invariants` agent before committing anything touching amounts, dates, user-scoped queries or multi-table writes; `migration-reviewer` agent on the migration before it is committed or applied.
- Commits via `/git-commit` (Conventional Commits, English). Each backlog task on its own branch (`task-<id>`), never on `main`.
- Every ruling made on the owner's behalf during execution goes to `docs/discovery/phase-5-execution-ledger.md` in the same commit as the code it concerns.

## Review Focus

The five inputs the spec implies, most likely to bite first. Each has
its test in the task named.

1. **A display currency the frozen rates do not hold** (added to the switch after a close). The month says it cannot convert, lists the reason, and Saved is not shown as zero. → Task 7, `monthResult` test "display currency missing from the frozen rates".
2. **An Inflow whose currency has no rate on its day** (connected later than the Inflow). It is listed as unconvertible in "Поступило" and in the month, never counted as zero. → Task 2, `inflowValue` test "no rate on the day".
3. **A close with a stale preview while another device has already closed the month.** The POST answers 409 `month_not_closable`; the screen refetches Snapshots and says the month is already closed, and nothing crashes. → Task 17, `CloseMonthPage` test "the month was closed elsewhere".
4. **Accounts that exist on only one side**: opened during the month, or archived with money on it. They count with a zero on the missing side, and the result names the archived one. → Task 7, two `monthResult` tests.
5. **A close on the same day as the previous one** (the cut-over day, or two closes in a row): the window is empty, Inflows are zero, and nothing throws. → Task 6, `closeWindow` test "empty window".

---

## Requirements trace

Every spec sentence that constrains the build, with the task that owns it.

| Spec              | Requirement                                                                                                         | Task                  |
| ----------------- | ------------------------------------------------------------------------------------------------------------------- | --------------------- |
| §1.1 d2, §3       | Saved excludes Revaluation; rates line separate                                                                     | 7                     |
| §1.1 d3, §1.3     | No Spend; Outflows one figure vs frozen plan                                                                        | 7, 11, 12, 22         |
| §1.1 d5, d13      | No cron; server takes the Snapshot at close; client preview                                                         | 12, 16, 17            |
| §1.1 d6, §3       | Window = between closes                                                                                             | 6                     |
| §1.1 d7           | Month named after the month just ended                                                                              | 6, 17                 |
| §1.1 d8           | Retake with a comment; latest only; same calendar month                                                             | 13, 17, 20            |
| §1.1 d8           | Only Money on Accounts                                                                                              | 7, 12                 |
| §1.1 d8, d12, §7  | Legacy import; cut-over month has no rates line; `--history-taken-on`                                               | 7, 15                 |
| §1.1 d8, §6       | Reminder; "Отложено" tile; two-step close; Итоги third segment; Budget limit only; "Поступило" at receipt-day rates | 18, 21, 17, 19, 22, 4 |
| §1.1 d9, d13      | Summary, bars, hatched bars + footnote for months with rates inside                                                 | 8, 19                 |
| §1.1 d10          | Yearly income not imported                                                                                          | — (nothing to build)  |
| §3 Rate history   | `pickRatesOn` single rule shared with the API                                                                       | 1, 3                  |
| §3 Close reminder | Payouts due 1st–10th; 5 days early counts; never blocks                                                             | 9, 18                 |
| §4                | Four tables, `snapshot_kind`, check constraints, `on delete no action`                                              | 11                    |
| §4                | `schema.dbml` updated, `spends` gone                                                                                | 11                    |
| §5                | `GET /snapshots`, `POST /snapshots`, `POST /snapshots/{id}/retake`, `GET /rates/history` (≤ 400 days)               | 12, 13, 3             |
| §5                | Every visible rate frozen, not only the Accounts' currencies                                                        | 12                    |
| §5                | Planned outgo frozen at the last day of the closed month                                                            | 10, 12                |
| §5                | `DELETE /accounts/{id}` 409 `account_in_snapshot`                                                                   | 14                    |
| §5                | Budgets API comment rewritten                                                                                       | 22                    |
| §6                | Close online-only; balances step works offline                                                                      | 17                    |
| §6                | `RouteError` on query errors; unconvertible Inflows listed                                                          | 17, 19, 20, 4         |
| §7                | Header labels, genitive months, consecutive months, `--force` legacy only                                           | 15                    |
| §8                | Playwright smoke: close a month, see it in Итоги                                                                    | 23                    |
| §11               | Definition of done                                                                                                  | 23                    |

## File map

```
packages/domain/src/{calendar.ts, rate-history.ts (new), snapshot.ts (new), month-result.ts (new), savings-summary.ts (new), close-reminder.ts (new), plan-read-models.ts, index.ts}
packages/domain/test/{calendar.test.ts, rate-history.test.ts, rate-history.property.test.ts, snapshot.test.ts, snapshot.property.test.ts, month-result.test.ts, month-result.property.test.ts, savings-summary.test.ts, close-reminder.test.ts, plan-read-models.test.ts}
packages/contracts/src/{snapshot.ts (new), rate.ts, index.ts}
supabase/migrations/<next>_snapshots.sql
docs/db/schema.dbml
apps/api/src/modules/snapshots/{application/{snapshot-repository.ts, dto.ts, snapshots.ts, close.ts, retake.ts}, infrastructure/{memory-snapshot-repository.ts, pg-snapshot-repository.ts}, http/routes.ts}
apps/api/src/modules/rates/{application/{get-rates.ts, get-rate-history.ts (new), rate-repository.ts}, infrastructure/{memory,pg}-rate-repository.ts, http/routes.ts}
apps/api/src/modules/accounts/{application/delete-account.ts, infrastructure/{memory,pg}-account-repository.ts}
apps/api/src/modules/budgets/application/budgets.ts
apps/api/src/{app.ts (Repos + snapshots, route), shared/db/pg-unit-of-work.ts, shared/errors/http.ts}
apps/api/test/{snapshots.test.ts, snapshots-retake.test.ts, rates-history.test.ts, accounts.test.ts, helpers/deps.ts}
apps/api/test/integration/{pg-snapshots.test.ts, pg-phase5-rls.test.ts}
apps/api/scripts/import/{history-mapper.ts (new), numbers.ts, run.ts}
apps/api/test/import/{history-mapper.test.ts, run-history.test.ts}
apps/web/src/modules/rates/{application/use-rate-history.ts (new), infrastructure/rates-api.ts, index.ts}
apps/web/src/modules/snapshots/{domain/mappers.ts, application/{use-snapshots.ts, use-close-month.ts, use-retake.ts, use-month-results.ts, use-close-preview.ts}, infrastructure/snapshots-api.ts, index.ts, offline.ts}
apps/web/src/modules/savings/{ui/{SavingsPage.vue, ResultsSegment.vue, ResultsSummary.vue, ResultsBars.vue, MonthList.vue, MonthResultPage.vue, CloseMonthPage.vue, CloseBalancesStep.vue, CloseResultStep.vue}, index.ts}
apps/web/src/modules/dashboard/{application/{build-dashboard.ts, use-dashboard.ts}, ui/{DashboardPage.vue, MonthStatsBlock.vue, CloseReminderBlock.vue (new)}}
apps/web/src/modules/budgets/ui/BudgetsSegment.vue
apps/web/src/{app/router.ts, shared/layout/nav.ts, shared/api/error-messages.ts, locales/{ru.json, en.json}}
apps/web/test/{use-rate-history.test.ts, dashboard-received.test.ts, use-month-results.test.ts, CloseMonthPage.test.ts, CloseReminderBlock.test.ts, ResultsSegment.test.ts, MonthResultPage.test.ts, SavingsPage.test.ts, DashboardPage.test.ts, BudgetsSegment.test.ts, fixtures/snapshots.ts}
apps/web/e2e/month-close.spec.ts
docs/discovery/phase-5-execution-ledger.md
```

`<next>` is the next free migration timestamp when Task 11 starts (the
last one at planning time is `20261201000026_idempotency_keys`).

## Task index

| #   | Task                                                                          | Backlog  |
| --- | ----------------------------------------------------------------------------- | -------- |
| 1   | Domain — `pickRatesOn`, `RateHistory`                                         | TASK-097 |
| 2   | Domain — `inflowValue`; `inflowsVsPlan` receives at the day's rate            | TASK-097 |
| 3   | API — `GET /rates/history`; `pickLatest` delegates to the domain              | TASK-097 |
| 4   | Web — `useRateHistory`; Home "Поступило" at receipt-day rates                 | TASK-097 |
| 5   | Domain — month helpers in `calendar.ts`                                       | TASK-098 |
| 6   | Domain — Snapshot types, `closableMonth`, `closeWindow`, `snapshotCapital`    | TASK-098 |
| 7   | Domain — `monthResult`, `monthResults`                                        | TASK-098 |
| 8   | Domain — `savingsSummary`                                                     | TASK-098 |
| 9   | Domain — `closeReminder`                                                      | TASK-098 |
| 10  | Domain + contracts — `monthPlannedOutgoUsd`, `previewSnapshot`, snapshot DTOs | TASK-034 |
| 11  | Database — snapshots migration, `schema.dbml`, RLS tests                      | TASK-034 |
| 12  | API — `snapshots` module: list and close                                      | TASK-034 |
| 13  | API — retake                                                                  | TASK-034 |
| 14  | API + web — deleting an Account a closed month holds                          | TASK-034 |
| 15  | Import — `history` kind                                                       | TASK-099 |
| 16  | Web — `snapshots` data module                                                 | TASK-100 |
| 17  | Web — `/close` in two steps, retake mode                                      | TASK-100 |
| 18  | Web — close reminder on Home                                                  | TASK-100 |
| 19  | Web — Итоги segment                                                           | TASK-102 |
| 20  | Web — the month screen `/results/:month`                                      | TASK-102 |
| 21  | Web — "Отложено в <месяц>" tile on Home                                       | TASK-102 |
| 22  | Web + API — Budgets without Spends                                            | TASK-101 |
| 23  | Smoke test, definition of done, ledger                                        | TASK-102 |

The Backlog column holds the backlog task that carries each plan task:

- TASK-097 Rate history
- TASK-098 Month model
- TASK-034 Snapshots storage and API
- TASK-099 Legacy import
- TASK-100 Close flow
- TASK-101 Budgets without Spends
- TASK-102 Итоги, with the smoke test and the definition of done

Dependencies: TASK-097 → TASK-098 → TASK-034 → {TASK-099, TASK-100} →
TASK-102. TASK-101 depends on nothing in this phase, but TASK-102 waits
for it too: the definition of done covers Budgets.

## Shared interfaces

Every task's **Interfaces** block refers to these exact names.

### `packages/domain`

```ts
// calendar.ts (Task 5)
export function monthOf(d: IsoDate): YearMonth;
export function addMonths(m: YearMonth, n: number): YearMonth;
export function compareMonths(a: YearMonth, b: YearMonth): number; // sign only
export function monthKey(m: YearMonth): string; // 'YYYY-MM'
export function parseMonthKey(s: string): YearMonth | null;
export function firstDayOf(m: YearMonth): IsoDate;
export function lastDayOf(m: YearMonth): IsoDate;

// rate-history.ts (Tasks 1–2)
export interface RateRowLike {
  base: string;
  date: IsoDate;
  source: RateSource;
}
export function pickRatesOn<T extends RateRowLike>(rows: readonly T[], date: IsoDate): T[];
export class RateHistory {
  constructor(rows: readonly Rate[], registry: CurrencyRegistry);
  tableOn(date: IsoDate): RateTable;
}
export function inflowValue(
  inflow: Inflow,
  history: RateHistory,
  display: Currency,
): Result<Money, RateMissingError | UnknownCurrencyError>;

// snapshot.ts (Tasks 6, 10)
export interface SnapshotBalance {
  accountId: string;
  amount: Money;
}
export interface ClosedSnapshot {
  id: string;
  month: YearMonth;
  kind: 'closed';
  takenOn: IsoDate;
  balances: SnapshotBalance[];
  rates: Rate[]; // rates all dated takenOn
  plannedOutgoUsd: Decimal | null;
  comment: string | null;
}
export interface LegacySnapshot {
  id: string;
  month: YearMonth;
  kind: 'legacy';
  takenOn: IsoDate | null;
  totals: Money[];
  comment: string | null; // USD, EUR, RUB
}
export type Snapshot = ClosedSnapshot | LegacySnapshot;
export interface CloseWindow {
  from: IsoDate;
  to: IsoDate;
} // inclusive; empty when from > to
export const LEGACY_CURRENCIES = ['USD', 'EUR', 'RUB'] as const;
export function closableMonth(snapshots: readonly Snapshot[], today: IsoDate): YearMonth | null;
export function closeWindow(
  previous: Snapshot | null,
  month: YearMonth,
  takenOn: IsoDate,
): CloseWindow;
export function snapshotTable(s: ClosedSnapshot, registry: CurrencyRegistry): RateTable;
export interface SnapshotCapital {
  total: Money | null;
  unconvertible: string[];
} // accountIds; total null = cannot convert
export function snapshotCapital(
  s: Snapshot,
  display: Currency,
  registry: CurrencyRegistry,
): SnapshotCapital;
export function monthPlannedOutgoUsd(input: {
  expenses: readonly Expense[];
  budgets: readonly Budget[];
  month: YearMonth;
  table: RateTable;
  registry: CurrencyRegistry;
}): Decimal | null; // null when nothing was planned
export function previewSnapshot(input: {
  month: YearMonth;
  today: IsoDate;
  accounts: readonly Account[];
  rates: readonly Rate[];
  plannedOutgoUsd: Decimal | null;
  comment: string | null;
}): ClosedSnapshot; // id 'preview'; active Accounts only

// month-result.ts (Task 7)
export interface MonthResult {
  month: YearMonth;
  kind: 'closed' | 'legacy';
  capital: Money | null;
  saved: Money | null;
  revaluation: Money | null;
  inflows: Money | null;
  outflows: Money | null;
  plannedOutgo: Money | null;
  includesRevaluation: boolean;
  window: CloseWindow | null;
  comment: string | null;
  leftAccounts: string[]; // in the previous Snapshot with money, absent now
  unconvertible: { accounts: string[]; inflows: string[] };
  notConvertible: boolean; // legacy month in a display currency it lacks
}
export function monthResult(input: {
  previous: Snapshot | null;
  current: Snapshot;
  inflows: readonly Inflow[];
  history: RateHistory;
  display: Currency;
  registry: CurrencyRegistry;
}): MonthResult;
export function monthResults(input: {
  snapshots: readonly Snapshot[];
  inflows: readonly Inflow[];
  history: RateHistory;
  display: Currency;
  registry: CurrencyRegistry;
}): MonthResult[]; // ascending by month

// savings-summary.ts (Task 8)
export interface SummaryBar {
  month: YearMonth;
  saved: Money | null;
  includesRevaluation: boolean;
}
export interface SavingsSummary {
  year: number;
  soFar: Money | null;
  average: Money | null;
  forecast: Money | null;
  bars: SummaryBar[]; // always 12, January first
  withRevaluation: number;
}
export function savingsSummary(
  results: readonly MonthResult[],
  display: Currency,
): SavingsSummary | null;

// close-reminder.ts (Task 9)
export const CLOSE_PAYOUT_DAY = 10;
export const PAYOUT_EARLY_DAYS = 5;
export type CloseReminder =
  { month: YearMonth; state: 'ready' } | { month: YearMonth; state: 'waiting'; pending: string[] }; // source names
export function closeReminder(input: {
  closable: YearMonth | null;
  sources: readonly IncomeSource[];
  inflows: readonly Inflow[];
  today: IsoDate;
}): CloseReminder | null;
```

### `packages/contracts` (Task 10)

```ts
SnapshotDtoSchema = {
  id, month: 'YYYY-MM', kind: 'closed' | 'legacy', takenOn: IsoDate | null,
  plannedOutgoUsd: DecimalString | null, comment: string | null,
  balances: { accountId: uuid, amount: DecimalString, currency: CurrencyCode }[],
  rates: { base: CurrencyCode, valueInUsd: PositiveDecimalString }[],
  totals: { currency: CurrencyCode, amount: DecimalString }[],
}
CloseMonthInputSchema   = { month: 'YYYY-MM', comment?: string (1..500) }
RetakeInputSchema       = { comment: string (1..500, trimmed non-empty) }
RateHistoryQuerySchema  = { from: IsoDate, to: IsoDate }
```

### API routes (Tasks 3, 12–14)

| Route                                 | Success                      | Errors                                                                  |
| ------------------------------------- | ---------------------------- | ----------------------------------------------------------------------- |
| `GET /snapshots`                      | 200 `SnapshotDto[]` by month | —                                                                       |
| `POST /snapshots` (`Idempotency-Key`) | 201 `SnapshotDto`            | 409 `month_not_closable`, 409 `month_already_closed`, 409 `no_accounts` |
| `POST /snapshots/{id}/retake`         | 200 `SnapshotDto`            | 404, 409 `snapshot_not_retakeable`                                      |
| `GET /rates/history?from&to`          | 200 `RateDto[]`              | 400 `range_too_long`, 400 `VALIDATION` (from > to)                      |
| `DELETE /accounts/{id}`               | 204                          | + 409 `account_in_snapshot`                                             |

### Web (Tasks 4, 16)

```ts
// @/modules/rates
export function useRateHistory(
  from: MaybeRef<IsoDate | null>,
  to: MaybeRef<IsoDate>,
): { history: ComputedRef<RateHistory | null>; isError: Ref<boolean> };
// @/modules/snapshots
export const SNAPSHOTS_KEY: readonly ['snapshots'];
export function useSnapshots(): { snapshots: ComputedRef<Snapshot[]>; isPending; isError };
export function useCloseMonth(): {
  close(input: { month: YearMonth; comment: string | null }): Promise<void>;
  isPending;
  error;
};
export function useRetake(): {
  retake(id: string, comment: string): Promise<void>;
  isPending;
  error;
};
export function useMonthResults(): {
  results: ComputedRef<MonthResult[]>;
  summary: ComputedRef<SavingsSummary | null>;
  closable: ComputedRef<YearMonth | null>;
  isPending;
  isError;
};
export function useClosePreview(month: MaybeRef<YearMonth | null>): {
  preview: ComputedRef<MonthResult | null>;
  isPending;
  isError;
};
```

---

## TASK-097: Rate history

### Task 1: Domain — `pickRatesOn`, `RateHistory`

**Files:**

- Create: `packages/domain/src/rate-history.ts`
- Modify: `packages/domain/src/index.ts`
- Test: `packages/domain/test/rate-history.test.ts`, `packages/domain/test/rate-history.property.test.ts`

**Interfaces:**

- Consumes: `Rate`, `RateSource`, `IsoDate` (`rate.ts`), `RateTable` (`rate-table.ts`), `CurrencyRegistry`.
- Produces: `RateRowLike`, `pickRatesOn`, `RateHistory`.

- [ ] **Step 1: Write the failing tests** in `rate-history.test.ts`:
  - `pickRatesOn picks the newest row on or before the date per base`: rows EUR api 2026-11-01 and 2026-11-03, date `2026-11-02` → the 11-01 row only.
  - `a manual row beats an api row of the same day`: EUR api and EUR manual both 2026-11-02 → the manual one.
  - `a newer api row beats an older manual row`: manual 11-01, api 11-02, date 11-02 → api.
  - `rows after the date are ignored`; `a base with no row on or before the date is absent`.
  - `RateHistory.tableOn converts with that day's rates`: EUR 1.10 on 11-01 and 1.20 on 11-05; `tableOn('2026-11-03').convert(Money.of('10','EUR'),'USD')` → `11`; `tableOn('2026-11-05')` → `12`.
  - `tableOn before the first row has only USD`: `rateOf('EUR')` is an error `RateMissingError`.
- [ ] **Step 2: Write the property test** in `rate-history.property.test.ts`: for arbitrary rows and dates, `pickRatesOn(rows, d)` returns at most one row per base, every returned row has `date <= d`, and no input row with `date <= d` for the same base is newer, or equally new and `manual` against an `api` winner.
- [ ] **Step 3: Run to verify RED.** `bunx turbo run test --filter=@magermoney/domain` → fails (module missing); scaffold the exports with throwing bodies and run again → each test fails on its assertion.
- [ ] **Step 4: Implement** `pickRatesOn` (one pass, per-base best with the tie-break above) and `RateHistory` (keeps rows sorted by date; `tableOn(d)` = `new RateTable(d, pickRatesOn(rows, d), registry)`). Export both from `index.ts`.
- [ ] **Step 5: Verify GREEN** with the same command; coverage stays 100 %.
- [ ] **Step 6: Commit** `feat(domain): add rate history with the per-day pick rule`.

### Task 2: Domain — `inflowValue`; "received" at the day's rate

**Files:**

- Modify: `packages/domain/src/rate-history.ts`, `packages/domain/src/plan-read-models.ts:134-200`
- Test: `packages/domain/test/rate-history.test.ts`, `packages/domain/test/plan-read-models.test.ts`

**Interfaces:**

- Consumes: Task 1; `Inflow` (`realisedRateToUsd` = USD for one unit, see `InflowSheet` copy "Сколько долларов дали за 1 {code}").
- Produces: `inflowValue`; `inflowsVsPlan` input gains `history: RateHistory` (received converts through it; expected keeps `table`).

- [ ] **Step 1: Write the failing tests:**
  - `inflowValue uses the rate of the receipt day`: 1000 RUB received 2026-11-03; RUB→USD 0.010 on 11-01, 0.012 on 11-04; display EUR at 1.10 on both days → `1000 × 0.010 / 1.10` exactly.
  - `inflowValue prefers the realised USD rate`: same Inflow with `realisedRateToUsd = 0.011` → `1000 × 0.011 / 1.10`.
  - `no rate on the day` (Review Focus 2): RUB has no row on or before the day → `err(RateMissingError)`.
  - `display USD with a realised rate needs no table rate`: → `1000 × 0.011`.
  - In `plan-read-models.test.ts`: `inflowsVsPlan converts received at the receipt day` (two Inflows on days with different rates sum their per-day values) and `an Inflow the history cannot price is listed in unconvertible` (kind `inflow`).
- [ ] **Step 2: Verify RED** (`--filter=@magermoney/domain`).
- [ ] **Step 3: Implement** `inflowValue` in `rate-history.ts`, and switch the `received` tally of `inflowsVsPlan` to it. Replace the docblock sentence "(today's rates; historical conversion is phase 5 analytics)" with the rule now in force.
- [ ] **Step 4: Verify GREEN**; update existing `inflowsVsPlan` tests to pass `history` (a `RateHistory` over the same rows as `table` keeps their expectations unchanged).
- [ ] **Step 5: Commit** `feat(domain): convert received inflows at the rate of their day`.

### Task 3: API — `GET /rates/history`

**Files:**

- Create: `apps/api/src/modules/rates/application/get-rate-history.ts`
- Modify: `apps/api/src/modules/rates/application/{get-rates.ts, rate-repository.ts}`, `apps/api/src/modules/rates/infrastructure/{memory,pg}-rate-repository.ts`, `apps/api/src/modules/rates/http/routes.ts`, `packages/contracts/src/rate.ts`
- Test: `apps/api/test/rates-history.test.ts`, `apps/api/test/integration/pg-rate-repository.test.ts`

**Interfaces:**

- Consumes: `pickRatesOn` (Task 1).
- Produces: `RateRepository.history(from: string, to: string, userId: string): Promise<RateRow[]>`; `RateHistoryQuerySchema`; route `GET /rates/history`.

- [ ] **Step 1: Write the failing tests** in `rates-history.test.ts` (on `createApp(testDeps(...))`):
  - `returns every row in the span plus the newest row before it per base and source` (rows 10-30, 11-01, 11-02 for EUR api; span 11-01..11-02 → 10-30, 11-01, 11-02).
  - `includes the caller's manual rows and never another person's`.
  - `rejects a span over 400 days` → 400 `range_too_long`; `rejects from after to` → 400.
  - In `get-rates` coverage: `GET /rates?date=` still answers as before (existing `rates-read.test.ts` stays green, now through `pickRatesOn`).
- [ ] **Step 2: Verify RED** (`bunx turbo run test --filter=@magermoney/api`).
- [ ] **Step 3: Implement.** `pickLatest(rows)` becomes `pickRatesOn(rows, maxDate)` mapped to `RateDto`. `history()` in pg: rows `where date between from and to` union `distinct on (base, source) … where date < from order by base, source, date desc`, both filtered `user_id is null or user_id = ${userId}`. The 400-day cap uses `daysBetween` from `calendar.ts`. Add `RateHistoryQuerySchema` to contracts and the route to OpenAPI.
- [ ] **Step 4: Add the integration test** in `pg-rate-repository.test.ts`: `history returns the span and the row before it`.
- [ ] **Step 5: Verify GREEN**; run `money-invariants` (user-scoped query, dates).
- [ ] **Step 6: Commit** `feat(api): serve the rates of a period`.

### Task 4: Web — `useRateHistory`; Home "Поступило" at receipt-day rates

**Files:**

- Create: `apps/web/src/modules/rates/application/use-rate-history.ts`
- Modify: `apps/web/src/modules/rates/{infrastructure/rates-api.ts, index.ts}`, `apps/web/src/modules/dashboard/application/{use-dashboard.ts, build-dashboard.ts}`
- Test: `apps/web/test/use-rate-history.test.ts`, `apps/web/test/dashboard-received.test.ts`, `apps/web/test/DashboardPage.test.ts`

**Interfaces:**

- Consumes: Task 2 (`inflowsVsPlan` with `history`), Task 3 route.
- Produces: `useRateHistory(from, to)` (query key `['rates', 'history', from, to]`, disabled while `from` is null).

- [ ] **Step 1: Write the failing tests:**
  - `useRateHistory builds a RateHistory from the response` and `exposes isError on a failed request`.
  - `dashboard-received.test.ts`: `buildDashboard` with two Inflows this month on days with different rates → `stats.income.amount` equals the sum of the per-day values; with a missing day rate → that Inflow's source is in the unconvertible list the tile names.
  - `DashboardPage.test.ts`: the "Поступило" tile shows the per-day sum (mounted inside `AppShell`, network mocked).
- [ ] **Step 2: Verify RED** (`--filter=@magermoney/web`).
- [ ] **Step 3: Implement.** `use-dashboard.ts` asks history from the first day of last month to today; `buildDashboard` passes it into both `inflowsVsPlan` calls (this month and last). While the history loads, the tiles show their skeleton as today.
- [ ] **Step 4: Verify GREEN**, then `bunx turbo run build --filter=@magermoney/web`, then render Home in the browser (360/1280, light/dark) and read the screenshot.
- [ ] **Step 5: Commit** `feat(web): count received money at the rate of its day`.

---

## TASK-098: Month model (domain)

### Task 5: Domain — month helpers

**Files:**

- Modify: `packages/domain/src/calendar.ts`
- Test: `packages/domain/test/calendar.test.ts`

**Interfaces:**

- Produces: `monthOf`, `addMonths`, `compareMonths`, `monthKey`, `parseMonthKey`, `firstDayOf`, `lastDayOf` (signatures in Shared interfaces).

- [ ] **Step 1: Write the failing tests:** `addMonths({2026,12},1)` → `{2027,1}`; `addMonths({2027,1},-1)` → `{2026,12}`; `addMonths(m, 0)` is `m`; `compareMonths` sign for earlier/equal/later across a year; `monthKey({2026,11})` → `'2026-11'`; `parseMonthKey('2026-11')` → `{2026,11}`, `parseMonthKey('2026-13')` and `'2026-1'` → `null`; `lastDayOf({2028,2})` → `'2028-02-29'`; `monthOf('2026-12-07')` → `{2026,12}`.
- [ ] **Step 2: Verify RED.** **Step 3: Implement** (reuse `toIso`, `lastOfMonth`). **Step 4: Verify GREEN.**
- [ ] **Step 5: Commit** `feat(domain): add month arithmetic to the calendar`.

### Task 6: Domain — Snapshot types, `closableMonth`, `closeWindow`, `snapshotCapital`

**Files:**

- Create: `packages/domain/src/snapshot.ts`
- Modify: `packages/domain/src/index.ts`
- Test: `packages/domain/test/snapshot.test.ts`, `packages/domain/test/snapshot.property.test.ts`

**Interfaces:**

- Consumes: Task 5; `RateTable`; `Money`.
- Produces: `Snapshot`, `ClosedSnapshot`, `LegacySnapshot`, `SnapshotBalance`, `CloseWindow`, `LEGACY_CURRENCIES`, `closableMonth`, `closeWindow`, `snapshotTable`, `snapshotCapital`.

- [ ] **Step 1: Write the failing tests:**
  - `closableMonth`:
    - with no Snapshots → the month before `today`;
    - latest Snapshot `2026-11`, today `2026-12-07` → `null`, because December is not over;
    - latest `2026-10`, today `2026-12-07` → `2026-11`;
    - latest `2026-11`, today `2027-01-02` → `2026-12`;
    - latest `2026-10`, today `2027-02-15` → `2026-11`, the earliest unclosed month;
    - legacy latest counts like closed.
  - `closeWindow`:
    - previous closed, taken `2026-12-12`; month `2026-12`, taken `2027-01-11` → `2026-12-13..2027-01-11`;
    - previous legacy with `takenOn` `2026-12-11` → starts `2026-12-12`;
    - previous legacy with `takenOn: null` → starts on the first of the month;
    - no previous → the first of the month;
    - **empty window** (Review Focus 5): previous taken `2027-01-11`, this one taken `2027-01-11` → `from > to`.
  - `snapshotCapital`:
    - closed → Σ balances converted with the frozen rates;
    - an Account whose currency the frozen rates lack → listed in `unconvertible` and left out of `total`;
    - legacy in `EUR` → the typed EUR total;
    - legacy in `GBP` → `total: null`.
- [ ] **Step 2: Write the property tests:**
  - for any chain of consecutive closes, the windows tile the timeline: each `from` is the previous `to` + 1 day;
  - `closableMonth` is never `>= monthOf(today)` and never a month that has a Snapshot.
- [ ] **Step 3: Verify RED** (scaffold, run again). **Step 4: Implement.** **Step 5: Verify GREEN** (100 %).
- [ ] **Step 6: Commit** `feat(domain): model snapshots, the closable month and its window`.

### Task 7: Domain — `monthResult`, `monthResults`

**Files:**

- Create: `packages/domain/src/month-result.ts`
- Test: `packages/domain/test/month-result.test.ts`, `packages/domain/test/month-result.property.test.ts`

**Interfaces:**

- Consumes: Tasks 1, 2, 6.
- Produces: `MonthResult`, `monthResult`, `monthResults`.

The table in spec §3 is the algorithm. Saved = Σ over the union of Account ids of (bₙ − bₙ₋₁) converted at the current frozen rates, with a missing side counting as zero. Revaluation = Σ bₙ₋₁ × (current rate − previous rate), both converted into the display currency through each Snapshot's own table. Inflows = Σ `inflowValue` over the Inflows with `receivedOn` in the window. Outflows = Inflows − Saved. The plan = `plannedOutgoUsd` converted with the current table.

- [ ] **Step 1: Write the failing tests:**
  - `closed → closed`, rates unchanged → Revaluation 0 and Saved = the capital change.
  - `closed → closed`, balances unchanged and EUR up → Saved 0 and Revaluation = the capital change.
  - `closed → closed`, mixed case → `saved + revaluation === capitalₙ − capitalₙ₋₁` and `outflows === inflows − saved` (exact `Decimal.eq`).
  - `an Account opened during the month counts as Saved` (Review Focus 4).
  - `an Account archived with money shows as an Outflow and is named in leftAccounts` (Review Focus 4).
  - `legacy → closed (cut-over)`: `revaluation === null`, `includesRevaluation === true`, Saved = Δ capital, Outflows = Inflows − Saved.
  - `legacy → legacy`: Saved = Δ typed totals; `inflows`, `outflows`, `plannedOutgo` null; `includesRevaluation === true`.
  - `the first Snapshot has no Saved`.
  - `display currency missing from the frozen rates` (Review Focus 1): `saved === null` and the reason is visible through `capital === null`; `legacy month in GBP` → `notConvertible === true`.
  - `an Inflow outside the window is ignored`, and `an Inflow on the close day counts`.
  - `monthResults sorts by month and pairs each Snapshot with the one before it`.
- [ ] **Step 2: Write the property tests:** the two identities above, for arbitrary balances, rates and Inflows; `includesRevaluation` is true exactly when `revaluation === null && saved !== null`.
- [ ] **Step 3: Verify RED.** **Step 4: Implement.** **Step 5: Verify GREEN.**
- [ ] **Step 6: Commit** `feat(domain): compute a closed month's result`.

### Task 8: Domain — `savingsSummary`

**Files:**

- Create: `packages/domain/src/savings-summary.ts`
- Test: `packages/domain/test/savings-summary.test.ts`

**Interfaces:**

- Consumes: Task 7.
- Produces: `SummaryBar`, `SavingsSummary`, `savingsSummary`.

- [ ] **Step 1: Write the failing tests:**
  - The year is that of the latest result. Results for 2026-01..2026-11 plus 2025-12 give `year 2026`; `bars.length === 12`, January first, December's `saved` null.
  - `soFar` = Σ known Saved of the year; `average = soFar / count(known)`; `forecast = capital(latest) + average × (12 − latest.month)`.
  - When December is closed, `forecast` equals December's capital.
  - `withRevaluation` counts the year's results with `includesRevaluation`.
  - No known Saved in the year → `average` and `forecast` null. No results at all → `null`.
  - A legacy month that is `notConvertible` is left out of `soFar` and `average`, and its bar is `saved: null`.
  - The property "`soFar` equals the sum of the bars' known values" belongs in this file as a fast-check test.
- [ ] **Step 2–5:** RED, implement, GREEN.
- [ ] **Step 6: Commit** `feat(domain): summarise the year of savings`.

### Task 9: Domain — `closeReminder`

**Files:**

- Create: `packages/domain/src/close-reminder.ts`
- Test: `packages/domain/test/close-reminder.test.ts`

**Interfaces:**

- Consumes: `payoutsBetween`, `addDays`, Task 5.
- Produces: `CLOSE_PAYOUT_DAY`, `PAYOUT_EARLY_DAYS`, `CloseReminder`, `closeReminder`.

The algorithm:

- The due payouts are `payoutsBetween(source, firstOfMonth(today), toIso(y, m, CLOSE_PAYOUT_DAY))` for each active source.
- Match greedily in date order. A payout dated _p_ takes the earliest unmatched Inflow of the same source with `receivedOn` in `[addDays(p, −PAYOUT_EARLY_DAYS), today]`.
- A due payout dated after today, or one left unmatched, puts its source's name in `pending`.

- [ ] **Step 1: Write the failing tests:**
  - `closable null → null`;
  - `no source pays between the 1st and the 10th → ready`;
  - `salary due on the 5th, nothing received, today the 3rd → waiting ["Salary"]`;
  - `received on the 5th → ready`;
  - `received 4 days early, on the last day of the previous month → ready`;
  - `received 6 days early → still waiting`;
  - `two payouts of one source due by the 10th and one Inflow → waiting`;
  - `an irregular source (no pay days) never blocks`;
  - `an ended source is not waited for`.
- [ ] **Step 2–5:** RED, implement, GREEN; domain coverage 100 %.
- [ ] **Step 6: Commit** `feat(domain): tell when the month can be closed`.

---

## TASK-034: Snapshots storage and API

### Task 10: Domain + contracts — planned outgo, preview, DTOs

**Files:**

- Modify: `packages/domain/src/snapshot.ts`
- Create: `packages/contracts/src/snapshot.ts`
- Modify: `packages/contracts/src/index.ts`
- Test: `packages/domain/test/snapshot.test.ts`, `packages/contracts/test/snapshot.test.ts`

**Interfaces:**

- Consumes: `monthPlan` (`plan-read-models.ts:52`), Task 6.
- Produces: `monthPlannedOutgoUsd`, `previewSnapshot`, `SnapshotDtoSchema`, `CloseMonthInputSchema`, `RetakeInputSchema`.

- [ ] **Step 1: Write the failing tests:**
  - `monthPlannedOutgoUsd` calls `monthPlan` with `today = lastDayOf(month)` and `display = USD`:
    - an Expense ended on the 15th of the month counts;
    - one starting in the next month does not;
    - with nothing active → `null`.
  - `previewSnapshot`:
    - keeps only non-archived Accounts;
    - stamps `takenOn = today`;
    - every rate carries `date = today`.
  - Contracts: `CloseMonthInputSchema` rejects `'2026-13'` and a 501-character comment; `RetakeInputSchema` rejects `'   '`.
- [ ] **Step 2–4:** RED, implement, GREEN (`--filter=@magermoney/domain`, `--filter=@magermoney/contracts`).
- [ ] **Step 5: Commit** `feat(domain,contracts): add the close preview, planned outgo and snapshot DTOs`.

### Task 11: Database — snapshots migration

**Files:**

- Create: `supabase/migrations/<next>_snapshots.sql`
- Modify: `docs/db/schema.dbml` (phase 5 block)
- Test: `apps/api/test/integration/pg-phase5-rls.test.ts`

**Interfaces:**

- Produces: the tables `snapshots`, `snapshot_balances`, `snapshot_rates` and `snapshot_totals`, and the type `snapshot_kind`, exactly as in spec §4.

- [ ] **Step 1: Write the failing integration tests:**
  - RLS: another person can neither read nor insert into any of the four tables;
  - `unique (user_id, month)` holds;
  - `closed` without `taken_on` is rejected, and `legacy` with or without it is accepted;
  - `month` not on the 1st is rejected;
  - deleting an Account a `snapshot_balances` row references fails with a foreign-key error;
  - deleting a Snapshot cascades to its rows.
- [ ] **Step 2: Write the migration.** Child tables carry `user_id` with RLS like `asset_valuations`. Add `index (account_id)` on `snapshot_balances`. Every amount is `numeric`, and `value_in_usd > 0`.
- [ ] **Step 3: Run `migration-reviewer`** on the file and fix what it finds. Do not apply the migration to any shared database. Integration tests run only against a database the executor owns, per the coordinator's rules.
- [ ] **Step 4: Update `schema.dbml`:**
  - remove `spends` and the "draft by cron → confirmed" note;
  - add `snapshot_kind`, `taken_on`, `planned_outgo_usd` and `snapshot_totals`;
  - drop `legacy_totals`.
- [ ] **Step 5: Verify** `bun run --cwd apps/api test:integration` (turbo has no `test:integration` task; run it only against a database the executor owns) and the unit gates.
- [ ] **Step 6: Commit** `feat(db): add snapshots for the month close`.

### Task 12: API — `snapshots` module: list and close

**Files:**

- Create: `apps/api/src/modules/snapshots/**` (layout in File map)
- Modify: `apps/api/src/app.ts` (`Repos.snapshots`, `app.route('/', snapshotRoutes(deps))`), `apps/api/src/shared/db/pg-unit-of-work.ts`, `apps/api/src/shared/errors/http.ts`, `apps/api/test/helpers/deps.ts`
- Test: `apps/api/test/snapshots.test.ts`

**Interfaces:**

- Consumes: Tasks 6, 10, 3 (`pickRatesOn`); `Repos.accounts`, `Repos.expenses`, `Repos.budgets`; `deps.rates.latestOnOrBefore`; `createOnce`.
- Produces: the `SnapshotRepository` interface below.

  ```ts
  list(userId): Promise<SnapshotRow[]>;
  latest(userId): Promise<SnapshotRow | null>;
  insertClosed(userId, data): Promise<SnapshotRow | null>;  // null = month already taken
  insertLegacy(userId, rows): Promise<number>;
  deleteLegacy(userId, months): Promise<number>;
  replaceClosed(userId, id, data): Promise<SnapshotRow>;
  holdsAccount(userId, accountId): Promise<boolean>;
  ```

- [ ] **Step 1: Write the failing tests** (fixed clock `2026-12-12`):
  - `GET /snapshots` is empty at first and returns only the caller's.
  - `POST /snapshots {month:'2026-11'}` freezes each active Account's latest balance, every rate visible that day (a connected currency that no Account uses included), and the plan:
    - `plannedOutgoUsd` = an active Expense plus a Budget limit converted to USD;
    - an archived Account is absent.
  - `closing a month that is not closable → 409 month_not_closable` (`'2026-12'` on 12-12; `'2026-10'` when November is the closable one).
  - `a second close of the same month → 409`; a repeat with the same `Idempotency-Key` → the first answer with `Idempotent-Replayed: true`.
  - `no active Account → 409 no_accounts`.
  - `editing a Budget after the close does not change the stored plannedOutgoUsd`.
  - Every case is filtered by `userId`: OTHER sees nothing and cannot close against another person's data.
- [ ] **Step 2: Verify RED** (`--filter=@magermoney/api`).
- [ ] **Step 3: Implement.** Read the rates outside the uow (`deps.rates.latestOnOrBefore(today)` → `pickRatesOn`). Inside `createOnce`'s transaction:
  - recheck the closable month against `repos.snapshots.list`;
  - read the Accounts, Expenses and Budgets through `repos`;
  - compute `monthPlannedOutgoUsd`;
  - call `insertClosed`, and map `null` to `month_already_closed`.

  The pg insert writes the Snapshot row with `on conflict (user_id, month) do nothing returning`, then its balances and rates.

- [ ] **Step 4: Verify GREEN**, then run `money-invariants`.
- [ ] **Step 5: Commit** `feat(api): close a month into a snapshot`.

### Task 13: API — retake

**Files:**

- Create: `apps/api/src/modules/snapshots/application/retake.ts`
- Modify: `apps/api/src/modules/snapshots/http/routes.ts`
- Test: `apps/api/test/snapshots-retake.test.ts`

**Interfaces:**

- Consumes: Task 12.
- Produces: `POST /snapshots/{id}/retake`.

- [ ] **Step 1: Write the failing tests:**
  - `retake on 2026-12-20 of the November close taken 12-12 replaces balances, rates, plan, takenOn and comment`;
  - `retake on 2027-01-02 → 409 snapshot_not_retakeable`;
  - `retake of a legacy Snapshot → 409`;
  - `retake of a Snapshot that is not the latest → 409`;
  - `empty comment → 400`;
  - `another person's id → 404`.
- [ ] **Step 2–4:** RED, implement (one `deps.uow`: lock by id, check rules, `replaceClosed`), GREEN; `money-invariants`.
- [ ] **Step 5: Commit** `feat(api): retake the latest closed month`.

### Task 14: API + web — deleting an Account a closed month holds

**Files:**

- Modify: `apps/api/src/modules/accounts/application/delete-account.ts`, `apps/api/src/modules/accounts/infrastructure/{memory,pg}-account-repository.ts`, `apps/web/src/shared/api/error-messages.ts`, `apps/web/src/locales/{ru,en}.json`
- Test: `apps/api/test/accounts.test.ts`, `apps/api/test/integration/pg-delete-account-concurrency.test.ts`, `apps/web/test/AccountDetailPage.test.ts`

**Interfaces:**

- Consumes: `snapshot_balances` (Task 11).
- Produces: the repository outcome `'has_snapshots'` → 409 `account_in_snapshot`.

- [ ] **Step 1: Write the failing tests:**
  - API: `deleting an Account a closed month holds → 409 account_in_snapshot`; an Account in no Snapshot is still deleted.
  - Web: the delete flow on the Account screen shows the new message for `account_in_snapshot` and offers archiving, as it does for `account_has_transfers`.
- [ ] **Step 2–4:** RED, implement (the pg delete checks `snapshot_balances` under the same lock), GREEN.
- [ ] **Step 5: Commit** `feat(accounts): refuse to delete an account a closed month holds`.

---

## TASK-099: Legacy import

### Task 15: Import — `history` kind

**Files:**

- Create: `apps/api/scripts/import/history-mapper.ts`
- Modify: `apps/api/scripts/import/{run.ts, numbers.ts}`, `apps/api/scripts/import-sheet.ts` (usage text), `AGENTS.md` § Scripts (one line: phase 5 adds `snapshots`)
- Test: `apps/api/test/import/history-mapper.test.ts`, `apps/api/test/import/run-history.test.ts`

**Interfaces:**

- Consumes: `findBlock`, `cellOf`, `parseRuNumber`, `SnapshotRepository.insertLegacy` and `deleteLegacy` (Task 12).
- Produces:

  ```ts
  parseRuMonth(raw: string): YearMonth | null;   // in numbers.ts
  mapHistory(rows: string[][], until: YearMonth): Result<MappedLegacyMonth[], ImportError>;
  ```

  and the CLI flags `--history`, `--history-until` and `--history-taken-on`.

- [ ] **Step 1: Write the failing tests:**
  - `parseRuMonth`: all twelve genitive names (`января` … `декабря`) with a year; a nominative `январь 2026` → `null`; `мая 2024` → `{2024,5}`.
  - `mapHistory`, on a synthetic CSV that has the header row «Месяц/Год, USD, EUR, RUB, Сохранено USD, Сохранено EUR, Сохранено RUB, Комментарий»:
    - reads the three totals and the comment, and ignores the «Сохранено» columns;
    - stops after `until`, so the live row and the forecast rows are not mapped;
    - a gap or a repeated month → `ImportError` naming both months;
    - an unreadable amount → every bad row is listed in one error.
  - `run-history.test.ts`:
    - `--history` without `--history-until` or `--history-taken-on` → the argument error;
    - `--history-taken-on` not after the last month → error;
    - existing Snapshots for those months stop the run unless `--force`;
    - `--force` deletes `legacy` Snapshots only and never a `closed` one;
    - the last month gets `takenOn`, the others `null`;
    - a dry run writes nothing.
- [ ] **Step 2–4:** RED, implement, GREEN (`--filter=@magermoney/api`).
- [ ] **Step 5: Commit** `feat(import): bring the savings history in as legacy months`.

---

## TASK-100: Close flow (web)

### Task 16: Web — `snapshots` data module

**Files:**

- Create: `apps/web/src/modules/snapshots/**` (File map), `apps/web/test/fixtures/snapshots.ts`
- Test: `apps/web/test/use-month-results.test.ts`

**Interfaces:**

- Consumes: Tasks 4, 6–10, 12–13. Through barrels: `useInflows`, `useIncomeSources` (`@/modules/income`), `useAccounts` (`@/modules/accounts`), `useExpenses` (`@/modules/expenses`), `useBudgets` (`@/modules/budgets`), `useRates`, `useRateHistory`, `useDisplayCurrency`, `todayIso` (`@/modules/rates`), `useCurrencyRegistry` (`@/modules/currencies`).
- Produces: the web block in Shared interfaces.

- [ ] **Step 1: Write the failing tests:**
  - `useMonthResults` maps DTOs to `Snapshot`s and returns `monthResults` and `savingsSummary`, recomputed when the display currency switches.
  - It asks rate history from the first window's `from` (null with only legacy Snapshots).
  - `closable` follows `closableMonth`.
  - `isError` is true when any source query fails.
  - `useClosePreview` returns `null` without a closable month. Otherwise it returns `monthResult(previous = latest, current = previewSnapshot(...))`, with `plannedOutgoUsd` from `monthPlannedOutgoUsd`.
  - `useCloseMonth`:
    - sends one `Idempotency-Key` per intent and keeps it on a retry after a network failure (ADR 0007);
    - renews the key once answered;
    - invalidates `SNAPSHOTS_KEY` on success and on 409.
  - Neither mutation is registered in the offline queue: with no connection `close()` rejects at once (ADR 0012).
- [ ] **Step 2–4:** RED, implement, GREEN; `bunx turbo run build --filter=@magermoney/web`.
- [ ] **Step 5: Commit** `feat(web): add the snapshots data module`.

### Task 17: Web — `/close` in two steps, retake mode

**Files:**

- Create: `apps/web/src/modules/savings/ui/{CloseMonthPage.vue, CloseBalancesStep.vue, CloseResultStep.vue}`
- Modify: `apps/web/src/modules/savings/index.ts`, `apps/web/src/app/router.ts` (`/close`, name `close-month`), `apps/web/src/shared/layout/nav.ts` (Goals owns `/close`, `/results`), `apps/web/src/shared/api/error-messages.ts`, locales
- Test: `apps/web/test/CloseMonthPage.test.ts`

**Interfaces:**

- Consumes: Task 16; `RecordBalanceSheet` (`@/modules/accounts`).
- Produces: route `close-month` (`/close`, optional query `retake=<id>`, `step=result`).

The step lives in the URL (`?step=result`) so the back button walks the
steps. The balances the sheet records reach the preview through the
accounts query cache; nothing is copied between the steps.

- [ ] **Step 1: Write the failing tests** (inside `AppShell`):
  - The bar title is "Закрыть ноябрь" when November is closable.
  - Step 1 lists the active Accounts, oldest update first, with how long ago each was updated. A tap opens `RecordBalanceSheet`, and after a recorded balance the row shows the new amount.
  - The bar action "Дальше" moves to step 2.
  - Step 2 shows capital then and now, Saved, the rates line (absent on the cut-over month, with the reason), Inflows, and Outflows beside the plan. The action "Закрыть" posts `{month, comment}` and navigates to `/results/2026-11`.
  - Offline: the action is disabled and the line about the network is shown. Step 1 still records balances.
  - **The month was closed elsewhere** (Review Focus 3): a 409 `month_not_closable` shows the error message, refetches Snapshots, and offers the way to Итоги.
  - Retake mode (`?retake=<id>`): the comment field opens with the current comment, an empty comment disables "Переснять", and success returns to the month screen.
  - With no closable month and no retake, the page says there is nothing to close and links to Итоги.
- [ ] **Step 2: Load `/frontend-design` and the ux-patterns MCP** (wizard/stepper and form patterns) before the markup. Then RED.
- [ ] **Step 3: Implement.** Copy goes through `/humanize-text`. Error keys: `month_not_closable`, `month_already_closed`, `no_accounts`, `snapshot_not_retakeable`.
- [ ] **Step 4: Verify GREEN**, build, render both steps and retake mode in the browser (360/1280, light/dark, offline), then `/impeccable`.
- [ ] **Step 5: Commit** `feat(web): close a month in two steps`.

### Task 18: Web — close reminder on Home

**Files:**

- Create: `apps/web/src/modules/dashboard/ui/CloseReminderBlock.vue`
- Modify: `apps/web/src/modules/dashboard/{application/use-dashboard.ts, ui/DashboardPage.vue}`, locales
- Test: `apps/web/test/CloseReminderBlock.test.ts`, `apps/web/test/DashboardPage.test.ts`

**Interfaces:**

- Consumes: `closeReminder` (Task 9), `useMonthResults().closable` (Task 16).

- [ ] **Step 1: Write the failing tests:**
  - The waiting state reads "Ноябрь не закрыт · ждём: Salary".
  - The ready state reads "Можно закрыть ноябрь" and links to `/close`.
  - With no closable month the block is absent.
  - The block sits above the stats tiles.
- [ ] **Step 2–4:** `/frontend-design`, RED, implement, GREEN, build, render (360/1280, light/dark), `/impeccable`.
- [ ] **Step 5: Commit** `feat(web): remind to close the month on Home`.

---

## TASK-102: Итоги

### Task 19: Web — Итоги segment

**Files:**

- Create: `apps/web/src/modules/savings/ui/{ResultsSegment.vue, ResultsSummary.vue, ResultsBars.vue, MonthList.vue}`
- Modify: `apps/web/src/modules/savings/ui/SavingsPage.vue` (`TABS` gains `'results'`; the bar action is "Закрыть <месяц>" while `closable`, otherwise nothing), locales (`savings.tabs.results` "Итоги")
- Test: `apps/web/test/ResultsSegment.test.ts`, `apps/web/test/SavingsPage.test.ts`

**Interfaces:**

- Consumes: `useMonthResults` (Task 16).

- [ ] **Step 1: Write the failing tests:**
  - `/goals?tab=results` shows the summary: so far, average, forecast. The forecast is worded as an estimate.
  - The bars: 12 slots. A month with `includesRevaluation` has a hatched bar and the text "вместе с курсами" in its accessible name. The footnote "2 месяца — вместе с курсами, как в таблице" appears while `withRevaluation > 0`.
  - The list: months newest first, grouped by year with the year's Saved in the header. Legacy months carry the "из таблицы" mark. A row links to `/results/YYYY-MM`.
  - In GBP the legacy months say they cannot be converted.
  - The bar action "Закрыть ноябрь" appears only while a month is closable.
  - Any query error → `RouteError`.
- [ ] **Step 2: `/frontend-design` and `dataviz`** before markup. Then RED.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Verify GREEN**, then build. Render at **320 px** too: three segment labels must fit the segmented control without overflow or truncation. Then 360/1280, light/dark, then `/impeccable`.
- [ ] **Step 5: Commit** `feat(web): add the Итоги segment`.

### Task 20: Web — the month screen

**Files:**

- Create: `apps/web/src/modules/savings/ui/MonthResultPage.vue`
- Modify: `apps/web/src/modules/savings/index.ts`, `apps/web/src/app/router.ts` (`/results/:month`, name `month-result`), locales
- Test: `apps/web/test/MonthResultPage.test.ts`

**Interfaces:**

- Consumes: Task 16; route `close-month` with `retake` (Task 17).

- [ ] **Step 1: Write the failing tests:**
  - The bar title is the month's name.
  - A closed month shows capital then and now, Saved, Revaluation, Inflows, and Outflows against the plan, with the comment.
  - The cut-over month says why there is no rates line.
  - A legacy month shows capital, Saved and the comment only.
  - An archived Account named in `leftAccounts` is named on screen.
  - Unconvertible Inflows are listed.
  - "Переснять" appears only on the latest closed month while it can still be retaken, and it opens `/close?retake=<id>`.
  - An unknown month → a not-found state.
- [ ] **Step 2–4:** `/frontend-design`, RED, implement, GREEN, build, render, `/impeccable`.
- [ ] **Step 5: Commit** `feat(web): show one closed month`.

### Task 21: Web — "Отложено в <месяц>" tile

**Files:**

- Modify: `apps/web/src/modules/dashboard/{application/build-dashboard.ts, ui/MonthStatsBlock.vue}`, locales
- Test: `apps/web/test/DashboardPage.test.ts`

**Interfaces:**

- Consumes: `useMonthResults().results` (Task 16).

- [ ] **Step 1: Write the failing tests:**
  - With at least one result with a known Saved, the second tile is "Отложено в <месяц>". It shows the latest such month (legacy included), with the delta against the month before (`up-is-good`), and links to `/goals?tab=results`.
  - With no Snapshots it stays "План трат" as today.
  - The ring above it still shows the planned outgo.
- [ ] **Step 2–4:** RED, implement, GREEN. Replace the tile's docblock: no "until Spend exists". Build, render, `/impeccable`.
- [ ] **Step 5: Commit** `feat(web): show last month's savings on Home`.

---

## TASK-101: Budgets without Spends

### Task 22: Web + API — Budgets without Spends

**Files:**

- Modify: `apps/web/src/modules/budgets/ui/BudgetsSegment.vue`, `apps/web/src/locales/{ru,en}.json` (remove `budgets.spentOf`, `budgets.spendNote`), `apps/api/src/modules/budgets/application/budgets.ts:71`
- Test: `apps/web/test/BudgetsSegment.test.ts`

**Interfaces:** none new. `DonutChart` already has `mode: 'breakdown'`.

- [ ] **Step 1: Write the failing tests:**
  - The ring is in `breakdown` mode: the month's limits by category, with the total in the middle.
  - Rows show the name and the limit, with no bar and no "0 из".
  - `budgets-spend-note` is absent.
  - No string in either locale mentions spends arriving later. A test greps both locale files for the removed keys.
- [ ] **Step 2–4:** RED, implement. Replace the docblock with what the segment shows now. If `CategoryRow` cannot render without `spent`, give the rows a plain row and do not fake a zero. Rewrite the API comment at `budgets.ts:71`: `DELETE` is unconditional because nothing refers to a Budget (ADR 0019). GREEN, build, render (360/1280, light/dark), `/impeccable`.
- [ ] **Step 5: Commit** `refactor(budgets): drop the spend placeholders`.

---

## TASK-102, continued: closing the phase

### Task 23: Smoke test, definition of done, ledger

**Files:**

- Create: `apps/web/e2e/month-close.spec.ts`, `docs/discovery/phase-5-execution-ledger.md`

- [ ] **Step 1: Write the Playwright smoke:**
  - sign in;
  - record a balance;
  - open `/close`, go to step 2, close the month with a comment;
  - see the month in Итоги and the "Отложено" tile on Home.

  It runs against the preview, as `smoke.spec.ts` does, with its own test user prefix.

- [ ] **Step 2: Walk the spec's §11 definition of done item by item** and record the evidence for each (test name, screenshot path, command output) in the ledger.
- [ ] **Step 3: Full gates:** `bun run lint && bun run typecheck && bun run test && bun run build`.
- [ ] **Step 4: Commit** `test(e2e): close a month end to end`.
