import { pushService } from './modules/push/infrastructure/service.js';
import { waitUntil } from '@vercel/functions';
import { SystemClock } from '@magermoney/domain';
import type { AppDeps } from './app.js';
import { assertJwtConfigured, type Env } from './shared/env.js';
import { createSupabaseJwks } from './shared/auth/jwt.js';
import { createDb } from './shared/db/client.js';
import { createErrorReporter } from './shared/errors/report.js';
import { environment, release } from './shared/release.js';
import { PgProfileRepository } from './modules/profiles/infrastructure/pg-profile-repository.js';
import { PgRateRepository } from './modules/rates/infrastructure/pg-rate-repository.js';
import { OpenErApiProvider } from './modules/rates/infrastructure/open-er-api-provider.js';
import { CoinGeckoProvider } from './modules/rates/infrastructure/coingecko-provider.js';
import { CatalogueRegistry } from './modules/rates/infrastructure/catalogue-registry.js';
import { PgUserCurrencyRepository } from './modules/currencies/infrastructure/pg-user-currency-repository.js';
import { pgRepos, pgUnitOfWork } from './shared/db/pg-unit-of-work.js';

/** Shared by the node server (`src/index.ts`) and the Vercel function (`src/vercel-entry.ts`, bundled to `api/index.js`). */
export function depsFromEnv(env: Env): AppDeps {
  assertJwtConfigured(env);
  const sql = createDb(env.DATABASE_URL);
  const rates = new PgRateRepository(sql);
  return {
    clock: new SystemClock(),
    jwtSecret: env.SUPABASE_JWT_SECRET,
    jwks: env.SUPABASE_URL ? createSupabaseJwks(env.SUPABASE_URL) : undefined,
    push:
      env.VAPID_PUBLIC_KEY && env.VAPID_PRIVATE_KEY && env.VAPID_SUBJECT && env.PUSH_ORIGIN
        ? pushService(sql, {
            publicKey: env.VAPID_PUBLIC_KEY,
            privateKey: env.VAPID_PRIVATE_KEY,
            subject: env.VAPID_SUBJECT,
            origin: env.PUSH_ORIGIN,
          })
        : undefined,
    cronSecret: env.CRON_SECRET,
    pushCronSecret: env.PUSH_CRON_SECRET,
    exposeDocs: env.NODE_ENV !== 'production',
    corsOrigins: env.CORS_ORIGINS,
    allowVercelPreviews: env.ALLOW_VERCEL_PREVIEWS,
    profiles: new PgProfileRepository(sql),
    /* The catalogue is the source of truth for currencies, not a list in the build (ADR 0006). */
    registry: new CatalogueRegistry(rates),
    rates,
    userCurrencies: new PgUserCurrencyRepository(sql),
    rateProviders: [
      new OpenErApiProvider(env.FIAT_RATES_URL),
      new CoinGeckoProvider(env.CRYPTO_RATES_URL),
    ],
    repos: pgRepos(sql),
    uow: pgUnitOfWork(sql),
    // Outside Vercel `waitUntil` does nothing: the server lives on by itself.
    reportError: createErrorReporter({ dsn: env.SENTRY_DSN, release, environment, waitUntil }),
  };
}
