import { describe, expect, it } from 'vitest';
import type { AccountDto } from '@magermoney/contracts';
import { balanceOrder } from '../src/modules/accounts/application/balance-order.js';
import { acc } from './fixtures/income-mount.js';

const at = (id: string, day: string | null, over: object = {}) =>
  acc(id, 'USD', {
    balanceRecordedAt: day && `${day}T09:00:00.000Z`,
    ...over,
  }) as unknown as AccountDto;
const ids = (accounts: AccountDto[]) => balanceOrder(accounts).map((a) => a.id);

describe('the order balances are written in', () => {
  it('starts with the one updated last and goes on with those left the longest', () => {
    expect(
      ids([
        at('week', '2026-12-20'),
        at('today', '2026-12-27'),
        at('autumn', '2026-09-01'),
        at('yesterday', '2026-12-26'),
      ]),
    ).toEqual(['today', 'autumn', 'week', 'yesterday']);
  });

  it('counts an account nobody wrote a balance for as left the longest', () => {
    expect(ids([at('old', '2026-01-01'), at('never', null), at('last', '2026-12-27')])).toEqual([
      'last',
      'never',
      'old',
    ]);
    expect(ids([at('one', null), at('two', null)])).toEqual(['one', 'two']);
  });

  it('leaves the archive out and keeps the owner’s order between equals', () => {
    expect(
      ids([
        at('gone', '2026-12-27', { archivedAt: '2026-12-27T00:00:00.000Z' }),
        at('b', '2026-12-01'),
        at('a', '2026-12-01'),
      ]),
    ).toEqual(['b', 'a']);
  });

  /* While amounts are hidden the order is still on the screen, so it must not follow them. */
  it('does not depend on what is on the accounts', () => {
    const rows = (balances: (string | null)[]) =>
      ['2026-12-03', '2026-12-27', '2026-11-01'].map((day, i) =>
        at(`a${i}`, day, { balance: balances[i] }),
      );
    const order = ids(rows(['1', '2', '3']));
    expect(ids(rows(['900', '-5', null]))).toEqual(order);
    expect(ids(rows([null, '0', '100000']))).toEqual(order);
  });
});
