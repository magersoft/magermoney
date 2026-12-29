<div align="center">
  <img src="apps/web/public/icons/192.png" alt="Magermoney" width="96" height="96">
  <h1>Magermoney</h1>
  <p>Personal multi-currency finance tracker. Replaces a spreadsheet kept by hand since 2015.</p>
</div>

Magermoney answers one question: how much, in what currency, and is it more than last month. It tracks where the money is (bank accounts, deposits, brokers, crypto wallets, cash), what comes in, what is planned to go out, and how fast savings goals are being reached, across a dozen fiat and crypto currencies at once.

It is a Vue 3 PWA, a Hono API on Vercel Functions, and Supabase Postgres, in one bun + Turborepo monorepo.

## How it works

A few decisions shape everything else. Each one has a record in [`docs/adr/`](docs/adr/).

- **Balances are declared, not derived.** You record "account X now holds Y". There is no transaction ledger to keep up with; earlier entries stay as history. ([ADR 0002](docs/adr/0002-declared-balances-not-transactions.md))
- **Money is decimal end to end.** `numeric` in Postgres, decimal strings over the wire, a `Money` value object in the domain. Never a float, never a bare number. ([ADR 0001](docs/adr/0001-decimal-money.md))
- **Read models run in the browser.** The API returns raw entities; dashboard, analytics and history are pure functions from `packages/domain`. Switching the display currency recomputes instantly and works offline. ([ADR 0003](docs/adr/0003-client-side-read-models.md))
- **Month-end snapshots freeze balances and rates,** not totals, so any month can be re-read in any currency later. ([ADR 0005](docs/adr/0005-snapshot-stores-balances-and-rates.md))
- **The web app never talks to Postgres directly.** A Hono service owns every use case; Supabase provides Postgres, Auth and row-level security as a second line of defence. ([ADR 0004](docs/adr/0004-hono-api-over-supabase.md))

The vocabulary (Account, Balance entry, Transfer, Goal, Snapshot, Saved, Revaluation, …) lives in [`CONTEXT.md`](CONTEXT.md). Use those words in code and copy.

## Repository layout

| Path                    | What it is                                                                                                                                             |
| ----------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `apps/web`              | Vue 3 PWA (Vite, TanStack Query). Modules in `src/modules/<name>/{domain,application,infrastructure,ui}`, one public `index.ts` each.                  |
| `apps/api`              | Hono API on Vercel Functions. Zod validation, OpenAPI at `/openapi.json` and Swagger UI at `/docs`. JWT verified via Supabase JWKS.                    |
| `packages/domain`       | Pure model: `Money`, `Currency`, `Rate`, calendar and pay schedule, plan read models. No framework imports, 100 % test coverage (Vitest + fast-check). |
| `packages/contracts`    | Zod schemas for DTOs and routes, shared by the API and the web client.                                                                                 |
| `packages/error-report` | What an error report may hold, and how it is sent.                                                                                                     |
| `packages/ui`           | Design system: shadcn-vue, Tailwind v4, motion-v, currency icon subset.                                                                                |
| `packages/config`       | Shared TypeScript and tooling config.                                                                                                                  |
| `supabase/migrations`   | Hand-written SQL migrations with RLS. No ORM.                                                                                                          |
| `docs/`                 | ADRs, DB schema (`db/schema.dbml`), visual direction, discovery log.                                                                                   |

Package boundaries are enforced by `eslint-plugin-boundaries` and `bun run lint:boundaries-check`.

## Getting started

### Prerequisites

- [bun](https://bun.sh) 1.3 and Node 24 (see `.nvmrc`)
- [Supabase CLI](https://supabase.com/docs/guides/cli) 2.117 and Docker, for the local Postgres + Auth stack

### Run locally

```bash
bun install
supabase start
bun run dev
```

Set `PORT` to run the local API on another port (default `3000`).

Then copy `.env.example` into `apps/api/.env.local` and `apps/web/.env.local`, filling the values printed by:

```bash
supabase status -o env
```

The web app runs on http://localhost:5173, the API on http://127.0.0.1:3000 with docs at `/docs`.

> [!NOTE]
> `supabase db reset` drops the local database, re-applies every migration and loads `supabase/seed.sql`. The seed contains fake exchange rates only. Never commit real data or `.env*` files.

### Scripts

| Command                                             | What it does                                     |
| --------------------------------------------------- | ------------------------------------------------ |
| `bun run dev`                                       | Web + API in watch mode via Turborepo            |
| `bun run test`                                      | Unit tests in every workspace                    |
| `bun run --filter @magermoney/api test:integration` | API + RLS tests against the local Supabase stack |
| `bun run --filter @magermoney/web test:e2e`         | Playwright end-to-end tests                      |
| `bun run --filter @magermoney/web test:e2e:update`  | The same across an update, over a built `dist`   |
| `bun run lint` / `bun run typecheck`                | ESLint and `tsc` / `vue-tsc` across the monorepo |
| `bun run build`                                     | Production build of every workspace              |
| `bun run format`                                    | Prettier                                         |

Husky + lint-staged run Prettier and ESLint on commit.

## Configuration

All variables are listed with comments in [`.env.example`](.env.example). The ones that matter most:

| Variable                                                      | Where     | Purpose                                                                                          |
| ------------------------------------------------------------- | --------- | ------------------------------------------------------------------------------------------------ |
| `DATABASE_URL`                                                | api       | Postgres connection string                                                                       |
| `SUPABASE_URL` / `SUPABASE_JWT_SECRET`                        | api       | JWT verification. JWKS (ES256) from the URL, HS256 secret as fallback. At least one is required. |
| `CRON_SECRET`                                                 | api       | Bearer token Vercel Cron sends to scheduled endpoints (not a user token)                         |
| `CORS_ORIGINS`, `ALLOW_VERCEL_PREVIEWS`                       | api       | Allowed browser origins                                                                          |
| `FIAT_RATES_URL`, `CRYPTO_RATES_URL`                          | api       | Upstream exchange-rate providers                                                                 |
| `VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY`, `VITE_API_URL` | web       | Auth and API endpoints for the browser                                                           |
| `SENTRY_DSN` / `VITE_SENTRY_DSN`                              | api / web | Where errors are reported to. Without them nothing is.                                           |

For deployed environments, pull them from Vercel inside each app directory:

```bash
vercel env pull .env.local
```

## Deployment

Both apps deploy to Vercel as separate projects. The API entry is `apps/api/src/vercel-entry.ts`, bundled by esbuild into `api/index.js` at deploy time (never committed).

Deploy the web project from Git. In **Environment Variables**, turn on [Enable access to System Environment Variables](https://vercel.com/docs/environment-variables/system-environment-variables). Vite injects the full `VERCEL_GIT_COMMIT_SHA` as `__APP_VERSION__`. Each new commit clears persisted answers on restore and keeps offline writes ([ADR 0009](docs/adr/0009-parked-writes-cross-a-release.md)).

The web project's build command requires the SHA even if system variables are disabled. For a [prebuilt deployment](https://vercel.com/docs/cli/deploy#when-not-to-use---prebuilt), supply the commit SHA when building the artifact. Local builds and dev use `local` without it, and Vitest uses `test`.

An error report ([ADR 0032](docs/adr/0032-errors-are-told-by-an-allow-list.md)) names a commit and places in the built files. To see the line of the source, save the event as JSON and run this with the `VITE_*` values of the deployment:

```bash
bun run where event.json --env-file apps/web/.env.local
```

CI on every pull request and every push to `main` runs lint, typecheck, unit tests and build alongside integration tests against a throwaway Supabase stack. Changes under `supabase/migrations/` also get `supabase db lint` and a schema-drift check that re-applies every migration from scratch.

After the build checks, Chromium, WebKit and the PWA update and error-report tests run in parallel. Each job builds against its own local API and Supabase stack. They need no deployment or repository secrets. The required `e2e` check succeeds only if all three jobs pass.

For the ordinary suite, set `E2E_PROJECT=chromium` or `E2E_PROJECT=webkit` to run one browser with its required journeys. Leave it unset to run both browsers or to use the update and error-report commands.

## Import from the spreadsheet

Export the sheets as CSV into `imports/` (git-ignored): "Счета" and the "Курсы пересчёта" block (History by years), the income sources sheet, "Поступления" and the expenses sheet. Then:

    cd apps/api
    bun run import -- --user you@example.com --accounts ../../imports/accounts.csv --rates ../../imports/rates.csv --dry-run
    bun run import -- --user you@example.com \
      --income-sources ../../imports/income-sources.csv --inflows ../../imports/inflows.csv \
      --expenses ../../imports/expenses.csv --as-budget "Groceries" --dry-run

Drop `--dry-run` to write. Only the kinds whose files are passed are touched; `--only accounts,rates,income,expenses,inflows` narrows that further.

- **Accounts, rates.** Every row becomes an Account with one Balance entry dated now (or `--recorded-at <ISO>`); yearly rates become manual rates dated January 1.
- **Native currency.** The income and expenses sheets show each amount in USD, EUR and RUB. The import takes the one that is a whole number; when none or several are, it takes `--fallback-currency` (default `EUR`) and marks the row `ambiguous` in the dry run. Fix such rows with `--currency-of "<name as in the sheet>=<CODE>"` (repeatable).
- **Income sources.** Only the first (monthly) table is read. Pay days and the primary mark are not in the sheet; set them in the app.
- **Inflows.** Stored in the source's currency (RUB with the day's realised rate, or USD) and never credited to an Account. A source that appears only in "Поступления" is created with a zero expected amount and an active period spanning its inflows. Without `--income-sources`, every source must already exist by name.
- **Expenses.** Only the first block up to "Итого". "Подписка …" rows go to the "Подписки" category, the rest to "Прочее"; `(yearly)` rows become yearly with the amount rebuilt as monthly × 12 (`approx`). `--as-budget "<name>"` (repeatable) imports a row as a Budget. Essential marks and billing days are set in the app.
- **Second run.** Each kind refuses when the user already has rows of it, unless `--force`. Forcing replaces accounts without transfers or inflows, uncredited inflows, and sources left without any inflow. Forcing the expenses kind deletes **every** expense and **every** budget you have, and then every expense category left without an expense — after such a run that is all of them, including categories you created in the app, together with their sort order; only what the sheet holds comes back. A source kept because an inflow of it was credited to an Account is reused by name and its gross amount, tax and commission are refreshed from the sheet; a different currency stops the run. A forced inflows import is refused outright while any inflow is still credited to an Account, because the deletion spares credited inflows and the sheet would insert them a second time — un-credit or delete them in the app, or run without `--inflows`. Everything runs in one transaction, and a dry run lists every problem of every sheet at once.

Against production use `bun --env-file=.env.prod.local scripts/import-sheet.ts …`.

## Working on the code

- Read [`AGENTS.md`](AGENTS.md) first: it maps the repo and lists the rules the code follows.
- Every user table has `user_id` and RLS; every use case filters by `userId`.
- Use cases return `Result` (neverthrow); HTTP error mapping lives in `apps/api/src/shared/errors`.
- Write the failing test first.
- Never log amounts, emails or tokens.
- Commits follow Conventional Commits, in English.
