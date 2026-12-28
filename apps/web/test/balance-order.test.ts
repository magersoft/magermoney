import { afterEach, describe, expect, it, vi } from 'vitest';
import type { AccountDto } from '@magermoney/contracts';
import { balanceOrder } from '../src/modules/accounts/application/balance-order.js';
import { acc } from './fixtures/income-mount.js';

const TODAY = '2026-12-27';
const at = (id: string, day: string | null, over: object = {}) => {
  const stamp = day && `${day}T09:00:00.000Z`;
  return acc(id, 'USD', {
    balanceRecordedAt: stamp,
    balanceDeclaredAt: stamp,
    ...over,
  }) as unknown as AccountDto;
};
const ids = (accounts: AccountDto[]) => balanceOrder(accounts, TODAY).map((a) => a.id);

afterEach(() => vi.unstubAllEnvs());

describe('the order balances are written in', () => {
  it('starts with the last one and goes on with those left the longest', () => {
    expect(
      ids([
        at('week', '2026-12-20'),
        at('autumn', '2026-09-01'),
        at('yesterday', '2026-12-26'),
        at('month', '2026-11-20'),
      ]),
    ).toEqual(['yesterday', 'autumn', 'month', 'week']);
  });

  /* 01:00 on the 27th in Almaty is still the 26th in UTC. */
  it('takes the day from the person’s own calendar', () => {
    vi.stubEnv('TZ', 'Asia/Almaty');
    const tonight = at('tonight', null, { balanceDeclaredAt: '2026-12-26T20:00:00.000Z' });
    expect(ids([tonight, at('week', '2026-12-20'), at('month', '2026-11-20')])).toEqual([
      'week',
      'month',
      'tonight',
    ]);
  });

  /* Whoever goes through all of them has the next one at the top, not the one just written. */
  it('puts what was updated today at the end, and starts with the last of the others', () => {
    const rows = (today: string[]) =>
      ids(
        ['a', 'b', 'c', 'd'].map((id, i) =>
          at(id, today.includes(id) ? TODAY : `2026-12-0${i + 1}`),
        ),
      );
    expect(rows([])).toEqual(['d', 'a', 'b', 'c']);
    expect(rows(['d'])).toEqual(['c', 'a', 'b', 'd']);
    expect(rows(['d', 'c'])).toEqual(['b', 'a', 'c', 'd']);
    expect(rows(['a', 'b', 'c', 'd'])).toEqual(['a', 'b', 'c', 'd']);
  });

  it('does not take a transfer or an inflow for an update of the balance', () => {
    const moved = { balanceRecordedAt: `${TODAY}T10:00:00.000Z` };
    expect(ids([at('kept', '2026-12-20'), at('moved', '2026-11-01', moved)])).toEqual([
      'kept',
      'moved',
    ]);
    expect(ids([at('kept', '2026-12-20'), at('only moved', null, moved)])).toEqual([
      'kept',
      'only moved',
    ]);
    /* Saved on the device before the API told the two apart: the date there is stands in. */
    expect(
      ids([at('new', '2026-12-20'), at('old', null, { ...moved, balanceDeclaredAt: undefined })]),
    ).toEqual(['new', 'old']);
    expect(
      ids([at('old', null, { ...moved, balanceDeclaredAt: undefined }), at('never', null)]),
    ).toEqual(['never', 'old']);
  });

  it('counts an account nobody wrote a balance for as left the longest', () => {
    expect(ids([at('old', '2026-01-01'), at('never', null), at('last', '2026-12-26')])).toEqual([
      'last',
      'never',
      'old',
    ]);
    expect(ids([at('one', null), at('two', null)])).toEqual(['one', 'two']);
  });

  it('leaves the archive out and keeps the owner’s order between equals', () => {
    expect(
      ids([
        at('gone', '2026-12-26', { archivedAt: '2026-12-27T00:00:00.000Z' }),
        at('b', '2026-12-01'),
        at('a', '2026-12-01'),
      ]),
    ).toEqual(['b', 'a']);
  });

  /* While amounts are hidden the order is still on the screen, so it must not follow them. */
  it('does not depend on what is on the accounts', () => {
    const rows = (balances: (string | null)[]) =>
      ['2026-12-03', TODAY, '2026-11-01'].map((day, i) =>
        at(`a${i}`, day, { balance: balances[i] }),
      );
    const order = ids(rows(['1', '2', '3']));
    expect(ids(rows(['900', '-5', null]))).toEqual(order);
    expect(ids(rows([null, '0', '100000']))).toEqual(order);
  });
});
