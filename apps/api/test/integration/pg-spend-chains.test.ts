import { expect, it } from 'vitest';
import { Decimal } from '@magermoney/domain';
import type { SpendDto } from '@magermoney/contracts';
import { deps, sql, usd } from './helpers.js';
import { fixture, day, key, version, result, budget, income } from './spend-fixture.js';

type Person = Awaited<ReturnType<typeof fixture>>;

// Independent of the journal walk: the test knows which manual balance was
// actually on top. Count transfers/inflows and present debit prices since it.
async function check(p: Person, anchor: string, budgetId: string) {
  const [row] = await sql`
  with b as (select * from balance_entries where user_id=${p.uid} and id=${anchor})
  select b.amount
   +coalesce((select sum(i.credited_amount) from balance_entries e
       join inflows i on e.inflow_id=i.id and e.user_id=i.user_id
       where e.user_id=b.user_id and e.account_id=b.account_id and e.created_at>b.created_at),0)
   -coalesce((select sum(t.amount_sent) from balance_entries e
       join transfers t on e.transfer_id=t.id and e.user_id=t.user_id
       where e.user_id=b.user_id and e.account_id=b.account_id and e.created_at>b.created_at),0)
   -coalesce((select sum(account_amount) from spends s where s.user_id=b.user_id and s.account_id=b.account_id and s.way='debit' and s.created_at>b.recorded_at),0) as expected,
   (select coalesce(sum(budget_amount),0) from spends where user_id=b.user_id and budget_id=${budgetId}) as total
  from b`;
  const actual = await p.account();
  expect(actual.stated?.id).toBe(anchor);
  expect(new Decimal(actual.balance!).eq(row!.expected)).toBe(true);
  const b = await deps.repos.budgets.findById(p.uid, budgetId);
  expect(new Decimal(b!.spends!.total).eq(row!.total)).toBe(true);
}

function shuffle<T>(values: T[], seed: number) {
  for (let i = values.length - 1; i > 0; i--) {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    const j = seed % (i + 1);
    [values[i], values[j]] = [values[j]!, values[i]!];
  }
  return values;
}

it.each([173, 514, 901, 1751])(
  'keeps the statement, current balance and budget through a shuffled two-currency history (seed %i)',
  async (seed) => {
    const p = await fixture('1000');
    const b = await budget(p, 'Food', 'EUR');
    await deps.repos.rates.upsertMany([
      { base: 'EUR', date: day, userId: p.uid, source: 'manual', value: '1.25' },
    ]);
    const credit = await income(p);
    const to = await deps.repos.accounts.create(p.uid, usd('Other'));
    const statements = new Map([[p.a.current!.id, '1000']]);
    let anchor = p.a.current!.id;
    const rows: SpendDto[] = [];
    const spend = async () => {
      rows.push(await p.create({ amount: '8', currency: 'EUR', budgetId: b.id }));
    };
    const manual = async () => {
      const entry = await p.balance('800');
      statements.set(entry.id, entry.amount);
      anchor = entry.id;
    };
    await spend();
    const actions = [
      spend,
      manual,
      async () => {
        const r = await p.balance('73', '2026-12-20T12:00:00.000Z');
        statements.set(r.id, '73');
      },
      async () => {
        if (!rows.length) await spend();
        rows[0] = await p.edit(rows[0]!, { amount: '16' });
      },
      async () => {
        await result(
          p.api(
            'POST',
            '/transfers',
            { fromAccountId: p.a.id, toAccountId: to.id, amountSent: '4' },
            key(),
          ),
        );
      },
      async () => {
        await credit('3');
      },
      async () => {
        if (!rows.length) await spend();
        expect((await p.remove(rows.pop()!)).status).toBe(204);
      },
      async () => {
        const r = await p.balance('700');
        expect((await p.api('DELETE', '/balances/' + r.id, undefined, version(r))).status).toBe(
          204,
        );
      },
      async () => {
        await result(p.api('POST', '/snapshots', { month: '2026-11' }, key()));
      },
      async () => {
        const stale = await p.quick();
        await spend();
        expect((await p.api('POST', '/spends', stale, key())).status).toBe(409);
      },
    ];
    for (const action of shuffle(actions, seed)) {
      await action();
      await check(p, anchor, b.id);
      const balances =
        await sql`select id,amount from balance_entries where user_id=${p.uid} and account_id=${p.a.id} and origin='manual'`;
      expect(new Map(balances.map((r) => [r.id, r.amount]))).toEqual(statements);
    }
  },
);

it('serializes twenty concurrent spend, balance, edit, transfer and close requests', async () => {
  const p = await fixture('2000');
  const b = await budget(p);
  const to = await deps.repos.accounts.create(p.uid, usd('Other'));
  const first = await p.create({ budgetId: b.id });
  const quick = await p.quick({ budgetId: b.id, queued: true });
  const calls = Array.from({ length: 20 }, (_, i) => {
    switch (i % 5) {
      case 0:
        return p.api('POST', '/spends', quick, key());
      case 1:
        return p.api('POST', '/accounts/' + p.a.id + '/balances', { amount: '1700' }, key());
      case 2:
        return p.api(
          'PATCH',
          '/spends/' + first.id,
          { amount: '19', seen: quick.seen },
          version(first),
        );
      case 3:
        return p.api(
          'POST',
          '/transfers',
          { fromAccountId: p.a.id, toAccountId: to.id, amountSent: '3' },
          key(),
        );
      default:
        return p.api('POST', '/snapshots', { month: '2026-11' }, key());
    }
  });
  const answers = await Promise.all(calls);
  const saved = await Promise.all(
    answers.map(async (r, i) => {
      expect([200, 201, 409]).toContain(r.status);
      const answer = (await r.json()) as {
        id?: string;
        amount?: string;
        code?: string;
        version?: string;
      };
      if (!r.ok) {
        expect(['month_already_closed', 'spend_balance_changed', 'record_changed']).toContain(
          answer.code,
        );
        return null;
      }
      return { i: i % 5, answer };
    }),
  );
  const success = saved.filter((x) => x !== null);
  expect(success.filter((r) => r.i === 1)).toHaveLength(4);
  expect(success.filter((r) => r.i === 3)).toHaveLength(4);
  expect(success.filter((r) => r.i === 4)).toHaveLength(1);
  const rows =
    await sql`select id,origin,amount,spent,spend_id,transfer_id,created_at>lag(created_at) over w as later
    from balance_entries where account_id=${p.a.id} and user_id=${p.uid}
    window w as (order by recorded_at,created_at,id) order by recorded_at,created_at,id`;
  let value = new Decimal('0');
  for (const [index, row] of rows.entries()) {
    if (index) expect(row.later).toBe(true);
    if (row.origin === 'manual') value = new Decimal(row.amount);
    else value = value.minus(row.origin === 'transfer' ? '3' : row.spent);
    expect(value.eq(row.amount)).toBe(true);
  }
  const spends = await deps.repos.spends.list(p.uid, { limit: 50 });
  expect(spends.length).toBe(1 + success.filter((r) => r.i === 0).length);
  for (const { i, answer } of success) {
    if (i === 1)
      expect(rows.some((r) => r.id === answer.id && r.amount === answer.amount)).toBe(true);
    if (i === 3) expect(rows.some((r) => r.transferId === answer.id)).toBe(true);
    if (i === 0 || i === 2) expect(spends.find((s) => s.id === answer.id)).toEqual(answer);
    if (i === 4)
      expect(await deps.repos.snapshots.findById(p.uid, answer.id!)).toMatchObject(answer);
  }
  const anchor = rows.filter((r) => r.origin === 'manual').at(-1)!.id;
  await check(p, anchor, b.id);
});
