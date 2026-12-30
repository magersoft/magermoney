import { err } from 'neverthrow';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { receiver, type Manner } from '@magermoney/error-report/test/receiver';
import { EVERYTHING, leaksIn, SECRETS } from '@magermoney/error-report/test/secrets';
import { createApp, type AppDeps } from '../src/app.js';
import { ProviderError } from '../src/modules/rates/application/rate-provider.js';
import { createErrorReporter } from '../src/shared/errors/report.js';
import { logger } from '../src/shared/logger.js';
import { memoryRepos, testDeps } from './helpers/deps.js';
import { authed, SECRET } from './helpers/http.js';

const RELEASE = 'e14897470cd5b7f6d2f1a0f7c1f0b0c7f4a7d9e1';

let service: Awaited<ReturnType<typeof receiver>>;
let kept: Promise<unknown>[];
beforeEach(async () => {
  service = await receiver();
  kept = [];
  vi.spyOn(logger, 'error').mockImplementation(() => undefined);
});
afterEach(() => service.close());

/** The error a real Postgres gives: it quotes the row it refused. */
const refused = () =>
  Object.assign(new Error(EVERYTHING), {
    name: 'PostgresError',
    code: '23514',
    detail: `Failing row contains (${EVERYTHING})`,
    parameters: Object.values(SECRETS),
  });

/** The app whose accounts cannot be read or written. */
function appWith(over: Partial<AppDeps> = {}, dsn: string | undefined = service.dsn) {
  const repos = memoryRepos();
  const fail = () => Promise.reject(refused());
  Object.assign(repos.accounts, { listByUser: fail, findById: fail, insert: fail, list: fail });
  return createApp(
    testDeps({
      jwtSecret: SECRET,
      repos,
      uow: fail,
      reportError: createErrorReporter({
        dsn,
        release: RELEASE,
        environment: 'test',
        waitUntil: (work) => void kept.push(work),
      }),
      ...over,
    }),
  );
}
const sent = () => Promise.all(kept);

const secretRequest = (app: ReturnType<typeof createApp>) =>
  authed(app, 'PATCH', `/accounts/${SECRETS.userId}?note=${encodeURIComponent(SECRETS.note)}`, {
    name: SECRETS.account,
    note: SECRETS.note,
  });

describe('an unexpected failure of the API', () => {
  it('is reported with the version, the place, the route and the time, and nothing private', async () => {
    const before = Date.now() / 1000;
    const res = await secretRequest(appWith());
    expect(res.status).toBe(500);
    expect(await res.json()).toEqual({ code: 'INTERNAL', message: 'Unexpected error' });
    await sent();

    expect(service.requests()).toBe(1);
    const [event] = service.events();
    expect(event).toMatchObject({
      platform: 'node',
      release: RELEASE,
      environment: 'test',
      transaction: '/accounts/:id',
      tags: { app: 'api', code: '23514' },
      exception: { values: [{ type: 'PostgresError' }] },
    });
    expect(event!.timestamp).toBeGreaterThanOrEqual(before);
    expect(JSON.stringify(event)).toContain('app:///');
    expect(leaksIn(service.text())).toEqual([]);
    // The token of this very request, and not only the invented one.
    expect(service.text()).not.toMatch(/eyJ|bearer/i);
  });

  it('is reported once for a hundred in a row', async () => {
    const app = appWith();
    for (let i = 0; i < 100; i++) expect((await secretRequest(app)).status).toBe(500);
    await sent();
    expect(service.requests()).toBe(1);
  });

  it('is told of thirty different ones an hour by one instance, all of one moment', async () => {
    const report = createErrorReporter({
      dsn: service.dsn,
      release: RELEASE,
      environment: 'test',
      waitUntil: (work) => void kept.push(work),
    })!;
    const fail = (from: number, to: number) => {
      for (let line = from; line <= to; line++) {
        const error = new Error(EVERYTHING);
        error.stack = `Error: ${EVERYTHING}\n    at f (file:///var/task/index.mjs:${line}:1)`;
        report(Promise.resolve({ error, at: Date.now() }));
      }
      return sent();
    };
    await fail(1, 30);
    expect(service.requests()).toBe(30);
    // By now nothing is on its way, so it is the limit that stops these.
    await fail(31, 35);
    expect(service.requests()).toBe(30);
  });

  it('is reported where nothing was thrown: the rates did not come', async () => {
    const app = appWith({
      rateProviders: [
        {
          kind: 'fiat',
          source: 'open-er-api',
          fetch: async () => err(new ProviderError('open-er-api', EVERYTHING)),
        },
      ],
    });
    const res = await app.request('/jobs/rates?kind=fiat', {
      headers: { authorization: 'Bearer cron', 'x-forwarded-for': SECRETS.ip },
    });
    expect(res.status).toBe(502);
    await sent();
    expect(service.events()).toMatchObject([
      { transaction: '/jobs/rates', tags: { code: 'PROVIDER_FAILED' } },
    ]);
    expect(leaksIn(service.text())).toEqual([]);
    // The answer itself was only looked at.
    expect(await res.json()).toMatchObject({ code: 'PROVIDER_FAILED' });
  });

  it('is not reported where the request is refused', async () => {
    const app = appWith();
    expect((await app.request('/accounts')).status).toBe(401);
    expect((await app.request('/nope')).status).toBe(404);
    expect((await authed(app, 'POST', '/accounts', { name: SECRETS.account })).status).toBe(400);
    expect((await app.request('/health')).status).toBe(200);
    expect(kept).toHaveLength(0);
    expect(service.requests()).toBe(0);
  });

  it.each(['silent', 'drops', 'refuses', 'limits'] as Manner[])(
    'is answered the same, and before the service is, when the service %s',
    async (manner) => {
      service.behave(manner);
      const app = appWith();
      let over = false;
      const res = await secretRequest(app);
      void sent().then(() => (over = true));
      expect(res.status).toBe(500);
      expect(await res.json()).toEqual({ code: 'INTERNAL', message: 'Unexpected error' });
      expect(kept).toHaveLength(1);
      if (manner === 'silent') {
        await vi.waitFor(() => expect(service.requests()).toBe(1));
        expect(over).toBe(false);
      } else await sent();
    },
  );

  it('goes on as before when the platform refuses to wait', async () => {
    const reportError = createErrorReporter({
      dsn: service.dsn,
      release: RELEASE,
      environment: 'test',
      waitUntil: () => {
        throw new Error('no request');
      },
    });
    expect((await secretRequest(appWith({ reportError }))).status).toBe(500);
  });

  it('goes nowhere without the address of the service', async () => {
    const reach = vi.spyOn(globalThis, 'fetch');
    for (const dsn of [undefined, '', 'not an address'])
      expect(createErrorReporter({ dsn, release: RELEASE, environment: 'test' })).toBeUndefined();
    const app = appWith({ reportError: undefined });
    const res = await secretRequest(app);
    expect(res.status).toBe(500);
    expect(await res.json()).toEqual({ code: 'INTERNAL', message: 'Unexpected error' });
    expect(reach).not.toHaveBeenCalled();
    reach.mockRestore();
  });
});

it('keeps spend amounts, notes and the rejected row out of both log and report', async () => {
  const app = appWith();
  const res = await authed(
    app,
    'POST',
    '/spends',
    {
      accountId: SECRETS.userId,
      amount: SECRETS.amount,
      note: SECRETS.note,
      currency: 'USD',
      spentOn: '2026-01-03',
      way: 'debit',
      seen: { current: null, stated: null },
    },
    SECRETS.userId,
    { 'idempotency-key': crypto.randomUUID() },
  );
  expect(res.status).toBe(500);
  await sent();
  expect(service.requests()).toBe(1);
  expect(leaksIn(service.text())).toEqual([]);
  const calls = vi.mocked(logger.error).mock.calls;
  expect(calls.length).toBeGreaterThan(0);
  expect(leaksIn(JSON.stringify(calls))).toEqual([]);
});
