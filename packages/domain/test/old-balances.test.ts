import { expect, it } from 'vitest';
import { oldBalanceList, overdueBalance } from '../src/old-balances.js';

it('orders only active accounts by manual declaration in the local calendar', () => {
  const row = (at: string | null) => ({ archivedAt: null, balanceDeclaredAt: at });
  const a = row('2026-03-01'),
    b = row(null),
    c = row('2026-03-02');
  expect(
    oldBalanceList([c, a, b, { ...b, archivedAt: 'closed' }, a], '2026-03-31', (s) => s),
  ).toEqual([b, a, a]);
  expect(overdueBalance(29)).toBe(false);
});
