import { afterEach, beforeEach, expect, it } from 'vitest';
import { receiver } from '@magermoney/error-report/test/receiver';
import { createApp } from '../src/app.js';
import { depsFromEnv } from '../src/bootstrap.js';
import { loadEnv } from '../src/shared/env.js';
import { logger } from '../src/shared/logger.js';

/*
 * What Vercel gives a function to say that it is not done: `@vercel/functions`
 * looks for it here. Kept to its name, because without it `waitUntil` silently
 * waits for nothing.
 */
const CONTEXT = Symbol.for('@vercel/request-context');
const world = globalThis as { [CONTEXT]?: unknown };

let service: Awaited<ReturnType<typeof receiver>>;
beforeEach(async () => {
  service = await receiver();
  logger.level = 'silent';
});
afterEach(async () => {
  delete world[CONTEXT];
  await service.close();
});

const env = (SENTRY_DSN?: string) =>
  loadEnv({
    // Nobody listens there: the way the API fails when its database is gone.
    DATABASE_URL: 'postgresql://zoya:tajny@127.0.0.1:1/ledger',
    SUPABASE_JWT_SECRET: 'test-secret-test-secret-test-secret-1234',
    CRON_SECRET: 'cron-secret',
    ...(SENTRY_DSN === undefined ? {} : { SENTRY_DSN }),
  });

it('the function is kept until the report of a lost database has gone', async () => {
  const kept: Promise<unknown>[] = [];
  world[CONTEXT] = { get: () => ({ waitUntil: (work: Promise<unknown>) => kept.push(work) }) };
  const res = await createApp(depsFromEnv(env(service.dsn))).request('/health');
  expect(res.status).toBe(500);
  expect(kept).toHaveLength(1);
  await kept[0];
  expect(service.events()).toMatchObject([
    { transaction: '/health', tags: { app: 'api', code: 'ECONNREFUSED' }, release: 'local' },
  ]);
  expect(service.text()).not.toMatch(/zoya|tajny|ledger|127\.0\.0\.1/);
});

it.each([undefined, '', '  '])('nothing is reported with SENTRY_DSN=%j', async (dsn) => {
  const deps = depsFromEnv(env(dsn));
  expect(deps.reportError).toBeUndefined();
  expect((await createApp(deps).request('/health')).status).toBe(500);
});
