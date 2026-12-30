import { expect, it } from 'vitest';
import { createApp } from '../../src/app.js';
import type { Sql } from '../../src/shared/db/client.js';
import { pgRepos } from '../../src/shared/db/pg-unit-of-work.js';
import { testDeps } from '../helpers/deps.js';
import { authed, SECRET } from '../helpers/http.js';
import { deps, sql } from './helpers.js';
import { budget, fixture, result, version } from './spend-fixture.js';

type Person = Awaited<ReturnType<typeof fixture>>;
function inside(tx: unknown) {
  const repos = pgRepos(tx as Sql);
  return createApp(testDeps({ repos, jwtSecret: SECRET }));
}
type Action = (app: ReturnType<typeof inside>) => Promise<Response>;

/** Hold the Account until PostgreSQL confirms the second request is waiting for this transaction.
 * Only then let the first request finish. No scheduler timing or unbounded race loops. */
async function behind(
  p: Person,
  second: Action,
  first: (app: ReturnType<typeof inside>) => Promise<void>,
) {
  let ready!: () => void;
  const locked = new Promise<void>((resolve) => {
    ready = resolve;
  });
  let waiting!: (pid: number) => void;
  const started = new Promise<number>((resolve) => {
    waiting = resolve;
  });
  const owner = sql.begin(async (tx) => {
    const [row] =
      await tx`select pg_backend_pid() as pid from accounts where user_id=${p.uid} and id=${p.a.id} for update`;
    ready();
    const pid = await started;
    await expect
      .poll(
        async () =>
          (await tx`select ${row!.pid}::int=any(pg_blocking_pids(${pid}::int)) as blocked`)[0]!
            .blocked,
      )
      .toBe(true);
    await first(inside(tx));
  });
  const queued = sql.begin(async (tx) => {
    await locked;
    const [row] = await tx`select pg_backend_pid() as pid`;
    waiting(row!.pid);
    return second(inside(tx));
  });
  return (await Promise.all([owner, queued]))[1];
}

it.each(['PATCH', 'DELETE'] as const)(
  'budget deletion must see a concurrent %s of its last Spend',
  async (method) => {
    const p = await fixture('100');
    const b = await budget(p);
    const spend = await p.create({ budgetId: b.id });
    const seen = await p.seen();
    const reply = await behind(
      p,
      (app) =>
        authed(
          app,
          'DELETE',
          '/budgets/' + b.id,
          { spends: { count: 1, total: '18' } },
          p.uid,
          version(b),
        ),
      async (app) => {
        const change = await authed(
          app,
          method,
          '/spends/' + spend.id,
          method === 'PATCH' ? { amount: '20', seen } : { seen },
          p.uid,
          version(spend),
        );
        expect(change.status).toBe(method === 'PATCH' ? 200 : 204);
      },
    );
    expect(await result(Promise.resolve(reply), 409)).toMatchObject({ code: 'budget_has_spends' });
    const current = await deps.repos.budgets.findById(p.uid, b.id);
    expect(current).not.toBeNull();
    expect(current!.spends?.count ?? 0).toBe(method === 'PATCH' ? 1 : 0);
    expect(current!.spends?.total ?? '0').toBe(method === 'PATCH' ? '20' : '0');
    expect((await p.account()).balance).toBe(method === 'PATCH' ? '80' : '100');
  },
);
