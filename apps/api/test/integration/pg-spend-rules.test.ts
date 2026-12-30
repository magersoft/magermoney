import { expect, it } from 'vitest';
import { deps, sql, usd } from './helpers.js';
import { budget, day, fixture, key, result, version } from './spend-fixture.js';

it('accepts a distribution on an unmarked account only while no active one is marked', async () => {
  const p = await fixture('1000');
  await deps.repos.accounts.update(p.uid, p.a.id, { isSpending: false });
  const b = await budget(p);
  const entry = await p.balance('900');
  const distribute = () =>
    p.api(
      'POST',
      '/spends/from-balance',
      { entry, spentOn: day, rows: [{ budgetId: b.id, amount: '50' }] },
      key(),
    );
  const other = await fixture();
  expect(other.a.isSpending).toBe(true);
  expect(await result(distribute())).toMatchObject([{ way: 'balance', accountId: p.a.id }]);
  const marked = await deps.repos.accounts.create(p.uid, { ...usd('Marked'), isSpending: true });
  expect((await distribute()).status).toBe(404);
  await deps.repos.accounts.setArchived(p.uid, marked.id, new Date().toISOString());
  expect((await distribute()).status).toBe(201);
  await deps.repos.accounts.setArchived(p.uid, p.a.id, new Date().toISOString());
  expect((await distribute()).status).toBe(404);
  expect(await deps.repos.spends.list(p.uid, { limit: 10 })).toHaveLength(2);
});

it('rejects the old version even if the same statement is still on top', async () => {
  const p = await fixture('1000');
  const entry = await p.balance('900');
  const { id: budgetId } = await budget(p);
  await result(p.api('PATCH', '/balances/' + entry.id, { amount: '920' }, version(entry)), 200);
  expect((await p.account()).current?.id).toBe(entry.id);
  const post = () =>
    p.api(
      'POST',
      '/spends/from-balance',
      { entry, spentOn: day, rows: [{ budgetId, amount: '50' }] },
      key(),
    );
  expect(await result(post(), 409)).toMatchObject({ code: 'spend_balance_changed' });
  expect(await deps.repos.spends.list(p.uid, { limit: 10 })).toHaveLength(0);
});

it('refuses to distribute a spend movement, even by its own current version', async () => {
  const p = await fixture('1000');
  const { id: budgetId } = await budget(p);
  await p.create();
  const entry = (await p.account()).current;
  expect(
    await result(
      p.api(
        'POST',
        '/spends/from-balance',
        { entry, spentOn: day, rows: [{ budgetId, amount: '5' }] },
        key(),
      ),
      409,
    ),
  ).toMatchObject({ code: 'spend_balance_changed' });
  expect(await deps.repos.spends.list(p.uid, { limit: 10 })).toHaveLength(1);
});

it('fixes the way of a spend once a statement has absorbed it', async () => {
  const p = await fixture('1000');
  const s = await p.create();
  await p.balance('950');
  expect(
    await result(
      p.api('PATCH', '/spends/' + s.id, { way: 'counted', seen: await p.seen() }, version(s)),
      409,
    ),
  ).toMatchObject({ code: 'spend_way_fixed' });
  expect(await deps.repos.spends.find(p.uid, s.id)).toEqual(s);
  expect((await p.account()).balance).toBe('950');
});

it('a lower, backdated balance says nothing fell', async () => {
  const p = await fixture('1000');
  const entry = await p.balance('900', '2026-12-29T00:00:00.000Z');
  expect(entry.fell).toBe('100');
  expect((await p.balance('500', '2026-12-28T00:00:00.000Z')).fell).toBeNull();
  expect((await p.account()).current?.id).toBe(entry.id);
});

it('a refund can reduce a pre-existing deficit on an ordinary account', async () => {
  const p = await fixture('100');
  const s = await p.create({ amount: '10' });
  // A journal already below zero, e.g. one imported before the account limit.
  await sql`update balance_entries set amount=amount-140 where user_id=${p.uid} and account_id=${p.a.id}`;
  expect((await p.account()).balance).toBe('-50');
  expect((await p.remove(s)).status).toBe(204);
  expect((await p.account()).balance).toBe('-40');
});

it('requires a current balance and refuses an archived account', async () => {
  const p = await fixture();
  const a = await deps.repos.accounts.create(p.uid, usd('Empty'));
  const empty = await p.quick({ accountId: a.id, seen: { current: null, stated: null } });
  expect(await result(p.api('POST', '/spends', empty, key()), 409)).toMatchObject({
    code: 'balance_required',
  });
  const input = await p.quick();
  await deps.repos.accounts.setArchived(p.uid, p.a.id, new Date().toISOString());
  expect((await p.api('POST', '/spends', input, key())).status).toBe(404);
  expect(await deps.repos.spends.list(p.uid, { limit: 10 })).toHaveLength(0);
});

it('requires the budget on the day of the spend and a nonzero price after conversion', async () => {
  const p = await fixture();
  const b = await budget(p, 'Food', 'EUR');
  await deps.repos.rates.upsertMany([
    { base: 'EUR', date: day, userId: p.uid, source: 'manual', value: '10' },
  ]);
  const post = async (patch: object) =>
    result(p.api('POST', '/spends', await p.quick({ budgetId: b.id, ...patch }), key()), 400);
  expect(await post({ spentOn: '2025-12-31' })).toMatchObject({ code: 'budget_inactive' });
  expect(await post({ amount: '0.01' })).toMatchObject({ code: 'amount_too_small' });
  expect(await deps.repos.spends.list(p.uid, { limit: 10 })).toHaveLength(0);
});
