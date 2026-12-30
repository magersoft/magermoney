import { OpenAPIHono, createRoute, z } from '@hono/zod-openapi';
import { cors } from 'hono/cors';
import { IDEMPOTENT_REPLAYED_HEADER } from '@magermoney/contracts';
import { requestId } from 'hono/request-id';
import type { JWTVerifyGetKey } from 'jose';
import type { Clock, CurrencyLookup } from '@magermoney/domain';
import { mountOpenApi } from './shared/openapi.js';
import { makeRecord } from '@magermoney/error-report';
import { environment, release } from './shared/release.js';
import { logger } from './shared/logger.js';
import { watchErrors, type ReportError } from './shared/errors/report.js';
import { refuseInvalid } from './shared/errors/validation.js';
import { profileRoutes } from './modules/profiles/http/routes.js';
import type { ProfileRepository } from './modules/profiles/application/profile-repository.js';
import { ratesRoutes } from './modules/rates/http/routes.js';
import { userCurrencyRoutes } from './modules/currencies/http/routes.js';
import type { UserCurrencyRepository } from './modules/currencies/application/user-currency-repository.js';
import { accountRoutes } from './modules/accounts/http/routes.js';
import { transferRoutes } from './modules/transfers/http/routes.js';
import { incomeSourceRoutes } from './modules/income-sources/http/routes.js';
import type { IncomeSourceRepository } from './modules/income-sources/application/income-source-repository.js';
import { inflowRoutes } from './modules/inflows/http/routes.js';
import type { InflowRepository } from './modules/inflows/application/inflow-repository.js';
import { expenseRoutes } from './modules/expenses/http/routes.js';
import type { ExpenseCategoryRepository } from './modules/expenses/application/category-repository.js';
import type { ExpenseRepository } from './modules/expenses/application/expense-repository.js';
import { spendRoutes } from './modules/spends/http/routes.js';
import { budgetRoutes } from './modules/budgets/http/routes.js';
import type { SpendRepository } from './modules/spends/application/spend-repository.js';
import type { BudgetRepository } from './modules/budgets/application/budget-repository.js';
import { goalRoutes } from './modules/goals/http/routes.js';
import type { GoalRepository } from './modules/goals/application/goal-repository.js';
import { assetRoutes } from './modules/assets/http/routes.js';
import type { AssetRepository } from './modules/assets/application/asset-repository.js';
import type { ValuationRepository } from './modules/assets/application/valuation-repository.js';
import type { RateRepository } from './modules/rates/application/rate-repository.js';
import type { RateProvider } from './modules/rates/application/rate-provider.js';
import { pushRoutes } from './modules/push/http/routes.js';
import type { pushService } from './modules/push/infrastructure/service.js';
import { jobRoutes } from './jobs/fetch-rates.js';
import type { UnitOfWork } from './shared/db/unit-of-work.js';
import type { AccountRepository } from './modules/accounts/application/account-repository.js';
import type { BalanceRepository } from './modules/accounts/application/balance-repository.js';
import type { TransferRepository } from './modules/transfers/application/transfer-repository.js';
import type { EditLock } from './shared/edits/edit-lock.js';
import type { IdempotencyRepository } from './shared/idempotency/idempotency-repository.js';
import { snapshotRoutes } from './modules/snapshots/http/routes.js';
import type { SnapshotRepository } from './modules/snapshots/application/snapshot-repository.js';

export interface Repos {
  /* Both of these are here because disconnecting a currency has to drop it from
     the person's reporting list in the same transaction. */
  profiles: ProfileRepository;
  userCurrencies: UserCurrencyRepository;
  accounts: AccountRepository;
  balances: BalanceRepository;
  transfers: TransferRepository;
  incomeSources: IncomeSourceRepository;
  inflows: InflowRepository;
  expenseCategories: ExpenseCategoryRepository;
  expenses: ExpenseRepository;
  budgets: BudgetRepository;
  spends: SpendRepository;
  goals: GoalRepository;
  assets: AssetRepository;
  valuations: ValuationRepository;
  /* Closed and imported months; a close reads accounts, expenses and budgets in the same transaction. */
  snapshots: SnapshotRepository;
  /* Rates read inside a write: a close freezes the rates of the day in its own transaction. */
  rates: RateRepository;
  /* The keys creates were sent with; written in the same transaction as the create itself. */
  idempotency: IdempotencyRepository;
  /* Holds a record while an edit compares its version and writes (ADR 0031). */
  edits: EditLock;
}

export type AppEnv = { Variables: { userId: string; requestId: string } };

export interface AppDeps {
  clock: Clock;
  /** HS256 fallback secret. Optional: `jwks` alone is enough. */
  jwtSecret?: string | undefined;
  jwks?: JWTVerifyGetKey | undefined;
  cronSecret: string;
  pushCronSecret?: string | undefined;
  push?: ReturnType<typeof pushService> | undefined;
  spendsReadOnly?: boolean;
  exposeDocs?: boolean | undefined;
  /** Exact origins allowed to send credentialed requests. */
  corsOrigins?: string[] | undefined;
  /** Also allow `https://*.vercel.app` preview deployments. */
  allowVercelPreviews?: boolean | undefined;
  profiles: ProfileRepository;
  /** The currency catalogue. `ready` loads it when it is backed by the database. */
  registry: CurrencyLookup & { ready?(): Promise<void> };
  rates: RateRepository;
  /** The signed-in person's connected currencies — a short list out of the catalogue. */
  userCurrencies: UserCurrencyRepository;
  rateProviders: RateProvider[];
  repos: Repos;
  uow: UnitOfWork<Repos>;
  /** Tells the error service of an answer 5xx. Absent, nothing is told (ADR 0032). */
  reportError?: ReportError | undefined;
}

const VERCEL_PREVIEW = /^https:\/\/[a-z0-9-]+\.vercel\.app$/;

/**
 * `credentials: true` plus a reflected origin lets any site read the API as the
 * signed-in user, so reflect only origins we actually ship.
 */
export function originAllowList(deps: AppDeps): (origin: string) => string | null {
  const allowed = new Set(deps.corsOrigins ?? ['http://localhost:5173']);
  return (origin) => {
    if (allowed.has(origin)) return origin;
    if (deps.allowVercelPreviews && VERCEL_PREVIEW.test(origin)) return origin;
    return null;
  };
}

export function createApp(deps: AppDeps) {
  const app = new OpenAPIHono<AppEnv>({ defaultHook: refuseInvalid });
  if (deps.reportError) app.use('*', watchErrors(deps.reportError));
  app.use('*', requestId());
  app.use(
    '*',
    cors({
      origin: originAllowList(deps),
      credentials: true,
      // The page asks about a record it has saved before instead of calling it new (ADR 0007).
      exposeHeaders: [IDEMPOTENT_REPLAYED_HEADER],
    }),
  );
  /*
   * Every use case reads the currency catalogue synchronously, deep inside a
   * `Result` chain, so it has to be in memory before any handler runs. One
   * query per cold start; a registry built from a literal list has nothing to
   * wait for and skips this.
   */
  app.use('*', async (c, next) => {
    await deps.registry.ready?.();
    await next();
  });
  app.notFound((c) => c.json({ code: 'NOT_FOUND', message: 'Route not found' }, 404));
  app.onError((e, c) => {
    // Postgres errors can include the entire rejected row, including notes.
    const failure = makeRecord({ app: 'api', environment, release }, { error: e, at: Date.now() });
    const id = c.get('requestId');
    logger.error({ failure, requestId: z.uuid().safeParse(id).data }, 'unhandled');
    return c.json({ code: 'INTERNAL', message: 'Unexpected error' }, 500);
  });

  app.openapi(
    createRoute({
      method: 'get',
      path: '/health',
      responses: {
        200: {
          description: 'ok',
          content: {
            'application/json': { schema: z.object({ ok: z.boolean(), date: z.string() }) },
          },
        },
      },
    }),
    (c) => c.json({ ok: true, date: deps.clock.today() }, 200),
  );

  app.route('/me', profileRoutes(deps));
  app.route('/me/currencies', userCurrencyRoutes(deps));
  app.route('/', ratesRoutes(deps));
  app.route('/', accountRoutes(deps));
  app.route('/', transferRoutes(deps));
  app.route('/', incomeSourceRoutes(deps));
  app.route('/', inflowRoutes(deps));
  app.route('/', expenseRoutes(deps));
  app.route('/', budgetRoutes(deps));
  app.route('/', spendRoutes(deps));
  app.route('/', goalRoutes(deps));
  app.route('/', assetRoutes(deps));
  app.route('/', snapshotRoutes(deps));
  app.route('/', jobRoutes(deps));
  app.route('/', pushRoutes(deps));

  mountOpenApi(app, deps.exposeDocs ?? true);
  return app;
}
