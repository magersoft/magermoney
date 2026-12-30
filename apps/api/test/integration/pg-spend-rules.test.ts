import { expect, it } from 'vitest';
import { deps, usd } from './helpers.js';
import { budget, day, fixture, key, result } from './spend-fixture.js';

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
