# Magermoney — guide for agents

Personal multi-currency finance tracker. Read `CONTEXT.md` (vocabulary) before naming anything, and `docs/adr/` before changing architecture.

## Layout

- `apps/web` Vue 3 PWA. Modules in `src/modules/<name>/{domain,application,infrastructure,ui}` with a public `index.ts`, plus one optional second entry `offline.ts` — query keys and the offline mutation registration only, no UI — which the composition root imports so a static import from `app/` cannot drag every screen into the entry chunk. Routed screens are exported from the barrel as async components for the same reason. Two modules own no data and only compose siblings through their barrels: `dashboard` (the home read model, `buildDashboard` is the pure core) and `plan` (the Plan screen with the income / expenses / budgets segments). A data module never imports another data module's screens; put a composed screen in one of these or add a new screen module. The top bar (`src/shared/layout/`) is navigation on the left, the screen's name in the middle and exactly one screen action on the right: a screen declares both with `usePageTitle` and `usePageAction` (label, `icon`, `ariaLabel`, handler, `disabled`, `pending`) from `page-bar.ts`, the bar never invents either, and what no screen claims stays empty — a bar left holding nothing is not rendered at phone width. The title is the phone's; a wide window puts the wordmark and the tab links in the middle instead, so a screen that sets a bar title keeps its own heading as `sr-only md:not-sr-only`. The bar cuts nothing: where it is narrow for its text (measured in `rem`, so a 320px phone and a large text are one case) the action shows its `icon` instead of the word and then the title takes its own line; give every action an `icon` and keep its word within the `ariaLabel`. The left corner is the back button's, on a phone in Settings too (`backShown` in `nav.ts`); where there is none it takes the `lead` slot, which the composition root fills (`shared/` may not reach into a module for the profile). The bar is for a one-word action over the screen («Изменить»); a step that commits something ends in a full-width button at its foot that names the object («Закрыть ноябрь»). A route with `meta: { wide: true }` gets a 72rem column instead of 48rem (`--page` in `AppShell`). A test that asserts about a title or an action must mount the screen inside `AppShell`. `/accounts` and `/accounts/:id` are one routed `AccountsScreen`: from 64rem it has the list and the account side by side, narrower it shows the one the address is about, and only the pane the address names (`leads`) claims the `h1` and the bar's title. Follow the `/vue-ddd-architecture` skill.
- With a device lock nothing of the account is in the document while `privacy.closed` (ADR 0024): `App.vue` puts `AccountApp` away with `KeepAlive`, `app/private-layer.ts` takes the sheets and toasts, `app/LockScreen.vue` stands in their place. So whatever belongs to the account is mounted inside `AccountApp`, a first-run setup too, and a portal keeps the `ConfigProvider` target: never a `<Teleport to="body">` of its own. A component left behind the lock is alive but detached, so it must not grab the focus or draw into the body.
- `apps/web/src/shared/relief` is the one picture of money («Рельеф», `docs/design/direction.md`, ADR 0020): one column a month, height is money on one linear scale from zero with its end written on it, never enlarged. A screen hands `ReliefStage` a `ReliefBody` and writes the same facts as text beside it; at most one stage per screen. Why the money changed is `ReasonBars`, two bars from one zero; a month from the sheet has no split and says its change in words instead. `MonthSteps` are the previous / next buttons every readable stage has beside it. On screen the money on accounts is «На счетах», never «Капитал». For months of capital both get their numbers from `useCapitalRelief` (`modules/snapshots`). `layout.ts` is the pure geometry behind both the flat drawing and the WebGL scene. Three.js is imported only by `engine/index.ts`, which only `loan.ts` fetches, dynamically (`test/relief-boundary.test.ts`). Lists of dated operations use `shared/dates/DayRail.vue`.
- `apps/api` Hono API on Vercel Functions (entry `src/vercel-entry.ts`, bundled by esbuild into `api/index.js` at deploy time, never committed). Modules in `src/modules/<name>/{application,infrastructure,http}`; `src/shared` for auth, db, errors, openapi. JWT verified via Supabase JWKS (ES256) with HS256 secret fallback. `src/shared/db/unit-of-work.ts` + `pg-unit-of-work.ts` provide `UnitOfWork<Repos>`: every multi-table write goes through `deps.uow(async (repos) => …)` so its statements share one transaction (`pgUnitOfWork` opens `sql.begin`; `memoryUnitOfWork` just hands over the same repositories for use-case tests). A credited Inflow writes its `origin = 'inflow'` Balance entry inside the same `deps.uow` that holds the Account lock (`modules/inflows/application/credit.ts`), the same rule Transfers follow.
- `packages/domain` pure model (Money, Currency, Rate…). No framework imports. 100 % test coverage.
- `packages/contracts` zod schemas for DTOs and routes → OpenAPI + client types. The web talks to the API through `apps/web/src/shared/api/client.ts` plus those zod schemas, not `hono/client`: importing the API's app type would break the package boundary.
- `packages/ui` the design system (shadcn-vue + Tailwind v4 + motion-v). Add components only via the shadcn-vue MCP / CLI. Components it generates import `@/…`; rewrite those to relative paths, or every consumer has to reproduce the alias. After changing `FIAT_FLAG` / `CRYPTO_KNOWN`, run `bun run icons:build` in `packages/ui` and commit `src/icons/subset.json`.
- `supabase/migrations` hand-written SQL. No ORM.

## Rules

- Money is decimal end to end (ADR 0001). Never `number` for amounts.
- An amount reaches the page only through `MoneyText`, `AmountLockup` or a formatter of `shared/money`: the mask of «hide amounts» lives there, and that is what protects it. Lint (`magermoney/no-raw-amount`) only notices an amount printed directly by name; a `computed`, `String(…)`, an attribute or `document.title` gets past it, so cover a new screen with a test that calls `leaks()`. Typed amounts go through `MoneyInput` / `PercentInput`, a free-text note is typed in a `NoteRow` and shown under `v-if="!amountsHidden()"`, an amount in a list row is an `AmountText`, so it is heard in words and not in bullets, a financial action starts with `if (!revealFirst()) return;`, a chart sits in `AmountFigure`. Nothing derived from amounts is worked out while they are hidden (a difference, its sign, «more» or «less», a colour, an icon): test with a value above and below the old one, the page must be the same. `RecordBalanceSheet` is the example. Never keep a formatted amount in a ref or a toast. The words of a refusal depend on the mask too: keep the error and build the text where it is shown (`toast(() => t(errorKeyFor(e, …)))`).
- Calendar dates are `IsoDate` strings; date arithmetic lives only in `packages/domain/src/calendar.ts`.
- Every user table has `user_id` + RLS; every use case filters by `userId`.
- Use cases return `Result` (neverthrow); HTTP mapping lives in `apps/api/src/shared/errors`.
- TDD: write the failing test first. Domain uses Vitest + fast-check.
- Commits: use the `/git-commit` skill (Conventional Commits, English).
- Never log amounts, emails or tokens. Never commit real data or `.env*`.

## Skills to use

- `/vue-ddd-architecture` — any structural change in `apps/web`.
- `docs/design/direction.md` — read it before any UI change: what each screen answers, the rules for scenes, amounts and motion, and the list of rules for the screens not redone yet.
- `/frontend-design` — BEFORE the first line of markup of any new screen or component.
- `/impeccable` — audit and polish any UI you touched, before handing off.
- `/animate` — any motion or transition. Presets live in `packages/ui/src/motion`.
- `/humanize-text:humanize-text` — all user-facing copy, including i18n strings in `apps/web/src/locales`.
- `/design-taste-frontend` — ONLY for auth pages and a future landing. Never for product screens.
- `/git-commit` — every commit.
- shadcn-vue MCP (`.mcp.json`) — adding components to `packages/ui`.

## Commands

- `bun install` · `bun run dev` · `bun run test` · `bun run lint` · `bun run typecheck` · `bun run build`
- Local DB: `supabase start` / `supabase db reset` (applies migrations + seed).
- Env: `vercel env pull .env.local` inside `apps/api` and `apps/web`.

## Scripts

- `apps/api/scripts/import-sheet.ts` — local-only CLI that imports the owner's spreadsheet exports into `accounts`/`balance_entries`/`rates` (phase 2) and `income_sources`/`inflows`/`expense_categories`/`expenses`/`budgets` (phase 3) and `snapshots`/`snapshot_totals` as legacy months (phase 5, `--history` with `--history-until` and `--history-taken-on`). Pure mappers live in `scripts/import/` (`block.ts` finds a table inside a sheet, `native-currency.ts` guesses which of the USD/EUR/RUB columns was typed); `run.ts` plans without the database (`planPhase3`) and writes in one transaction. Never reads real data from the repo (`imports/` is git-ignored; tests use synthetic CSVs only); run from `apps/api` as `bun run import -- --user <email> [...] --dry-run`.
