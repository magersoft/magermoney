import { expect, it } from 'vitest';
import { FixedClock } from '@magermoney/domain';
import { closeMonth } from '../../src/modules/snapshots/application/close.js';
import { retakeSnapshot } from '../../src/modules/snapshots/application/retake.js';
import { createSpend } from '../../src/modules/spends/application/spends.js';
import { pgRepos } from '../../src/shared/db/pg-unit-of-work.js';
import type { Sql } from '../../src/shared/db/client.js';
import { deps, sql, newDbUser, usd } from './helpers.js';

function gate() {
  let resolve!: () => void;
  const promise = new Promise<void>((r) => {
    resolve = r;
  });
  return { promise, resolve };
}

it('a close and a retake waiting on the account follow everything they freeze', async () => {
  const uid = await newDbUser('close');
  const a = await deps.repos.accounts.create(uid, usd('Cash'), {
    amount: '100',
    recordedAt: '2026-01-01T00:00:00.000Z',
  });
  await deps.repos.userCurrencies.connect(uid, 'USD');
  const clock = new FixedClock(new Date('2026-12-12T10:00:00.000Z'));
  let id = '';
  for (const expected of ['90', '80']) {
    const started = gate();
    const release = gate();
    const spend = sql.begin(async (tx) => {
      const repos = pgRepos(tx as unknown as Sql);
      const [current] = await repos.accounts.lock(uid, [a.id]);
      started.resolve();
      await release.promise;
      return (
        await createSpend({ ...deps, repos, uow: (fn) => fn(repos) }, uid, {
          accountId: a.id,
          amount: '10',
          currency: 'USD',
          spentOn: '2026-12-12',
          way: 'debit',
          seen: { current: current!.current!, stated: current!.stated! },
        })
      )._unsafeUnwrap();
    });
    await started.promise;
    const closing = sql.begin(async (tx) => {
      const [backend] = await tx`select pg_backend_pid() as pid`;
      const repos = pgRepos(tx as unknown as Sql);
      const ctx = {
        ...deps,
        clock,
        repos,
        uow: <T>(fn: (r: typeof repos) => Promise<T>) => fn(repos),
      };
      const request = id
        ? retakeSnapshot(ctx)(uid, id, { comment: 'Retake' })
        : closeMonth(ctx)(uid, { month: '2026-11' });
      try {
        await expect
          .poll(
            async () =>
              (await sql`select cardinality(pg_blocking_pids(${backend!.pid}::int)) as n`)[0]!.n,
          )
          .toBeGreaterThan(0);
      } finally {
        release.resolve();
      }
      return (await request)._unsafeUnwrap();
    });
    const [s, frozen] = await Promise.all([spend, closing]);
    id = frozen.id;
    expect(frozen.balances[0]!.amount).toBe(expected);
    const [row] = await sql`select b.created_at>s.created_at as follows
    from snapshot_balances b join spends s on s.account_id=b.account_id and s.user_id=b.user_id
    where b.user_id=${uid} and b.snapshot_id=${id} and s.id=${s.id}`;
    expect(row!.follows).toBe(true);
    expect(await deps.repos.spends.list(uid, { limit: 10, knownAfter: frozen.takenAt! })).toEqual(
      [],
    );
  }
});
