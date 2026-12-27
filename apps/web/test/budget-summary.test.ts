import { describe, expect, it } from 'vitest';
import { CurrencyRegistry, Decimal, Money, RateTable } from '@magermoney/domain';
import type { BudgetDto } from '@magermoney/contracts';
import { summariseBudgets } from '../src/modules/budgets/application/budget-summary.js';

const reg = CurrencyRegistry.sample();
const table = new RateTable(
  '2026-09-17',
  [{ base: 'EUR', quote: 'USD', value: new Decimal('1.2'), date: '2026-09-17', source: 'api' }],
  reg,
);
const b = (over: Partial<BudgetDto>): BudgetDto => ({
  id: 'b',
  name: 'Groceries',
  icon: null,
  monthlyLimit: '1000',
  currency: 'EUR',
  activeFrom: '2026-01-01',
  activeTo: null,
  ...over,
});

describe('summariseBudgets', () => {
  it('totals active limits in the display currency and sets ended budgets aside', () => {
    const s = summariseBudgets(
      [
        b({ id: 'a' }),
        b({ id: 'c', name: 'Taxi', monthlyLimit: '50', currency: 'USD' }),
        b({ id: 'd', activeTo: '2026-02-01' }),
      ],
      table,
      reg,
      'USD',
      '2026-09-17',
    )!;
    expect(s.active.map((x) => x.id)).toEqual(['a', 'c']);
    expect(s.total.round().toString()).toBe('1250');
    expect(s.ended.map((x) => x.id)).toEqual(['d']);
  });

  it('keeps a budget that has not started apart, the nearest first, and out of the total', () => {
    const s = summariseBudgets(
      [
        b({ id: 'far', name: 'Camp', activeFrom: '2027-06-01' }),
        b({ id: 'later', name: 'Holiday', activeFrom: '2026-09-18', currency: 'BTC' }),
        b({ id: 'today', name: 'Taxi', activeFrom: '2026-09-17' }),
      ],
      table,
      reg,
      'USD',
      '2026-09-17',
    )!;
    expect(s.active.map((x) => x.id)).toEqual(['today']);
    expect(s.later.map((x) => x.id)).toEqual(['later', 'far']);
    expect(s.ended).toEqual([]);
    expect(s.unconvertible).toEqual([]);
    expect(s.total.round().toString()).toBe('1200');
  });

  it('slices the month by category: converted limits, largest first, adding up to the total', () => {
    const s = summariseBudgets(
      [
        b({ id: 'taxi', name: 'Taxi', monthlyLimit: '50', currency: 'USD' }),
        b({ id: 'food', name: 'Food', monthlyLimit: '1000', currency: 'EUR' }),
        b({ id: 'gifts', name: 'Gifts', monthlyLimit: '50', currency: 'USD' }),
        b({ id: 'coin', name: 'Coin', currency: 'BTC' }),
        b({ id: 'old', activeTo: '2026-02-01' }),
      ],
      table,
      reg,
      'USD',
      '2026-09-17',
    )!;
    /* A tie goes by name, so the ring does not reshuffle between two renders. */
    expect(s.slices.map((x) => x.budget.id)).toEqual(['food', 'gifts', 'taxi']);
    expect(s.slices.map((x) => x.limit.toString())).toEqual(['1200', '50', '50']);
    expect(s.slices.every((x) => x.limit.currency.code === 'USD')).toBe(true);
    const sum = s.slices.reduce(
      (acc, x) => acc.add(x.limit)._unsafeUnwrap(),
      Money.zero(s.total.currency),
    );
    expect(sum.compare(s.total)._unsafeUnwrap()).toBe(0);
  });

  it('lists unconvertible budgets and is undefined without rates', () => {
    expect(
      summariseBudgets([b({ currency: 'BTC' })], table, reg, 'USD', '2026-09-17')!.unconvertible,
    ).toHaveLength(1);
    expect(summariseBudgets([], undefined, reg, 'USD', '2026-09-17')).toBeUndefined();
  });
});
