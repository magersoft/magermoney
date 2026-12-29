import { expect, it } from 'vitest';
import fc from 'fast-check';
import {
  CurrencyRegistry,
  Decimal,
  Money,
  RateTable,
  allocateGoals,
  liveTarget,
  type GoalClaim,
} from '../src/index.js';

const registry = CurrencyRegistry.sample();
const currency = (code: string) => registry.get(code)._unsafeUnwrap();
const money = (n: number | string, code = 'USD') => Money.of(n, currency(code));
const today = '2026-01-02';
const table = new RateTable(
  today,
  [{ base: 'EUR', quote: 'USD', value: new Decimal(3), date: today, source: 'api' }],
  registry,
);
const claim = (id: string, target: Money | null, sortOrder = 0): GoalClaim => ({
  id,
  target,
  sortOrder,
});
const pot = (id: string, balance: Money, ...goalIds: string[]) => ({ id, balance, goalIds });

it('conserves every balance and uses exclusive money first regardless of input order', () => {
  const cents = fc.integer({ min: 0, max: 100000 });
  fc.assert(
    fc.property(cents, cents, cents, cents, cents, (own, x, y, a, b) => {
      const goals = [claim('b', money(b), 1), claim('a', money(a)), claim('c', money(1), 2)];
      const accounts = [
        pot('y', money(y), 'c', 'b', 'a'),
        pot('x', money(x), 'a', 'b', 'c'),
        pot('z', money(own), 'a'),
      ];
      const split = allocateGoals(goals, accounts, table);
      expect(allocateGoals([...goals].reverse(), [...accounts].reverse(), table)).toEqual(split);
      const get = (g: string, k: string) => split.get(g)!.get(k)!.amount.toNumber();
      for (const [k, n] of [
        ['x', x],
        ['y', y],
      ] as const) {
        const parts = goals.map((g) => get(g.id, k));
        expect(Math.min(...parts)).toBeGreaterThanOrEqual(0);
        expect(parts.reduce((s, p) => s + p, 0)).toBe(n);
      }
      const first = Math.min(Math.max(0, a - own), x + y);
      expect(get('a', 'z')).toBe(own);
      expect(get('a', 'x')).toBe(Math.min(first, x));
      expect(get('a', 'x') + get('a', 'y')).toBe(first);
      expect(get('b', 'x') + get('b', 'y')).toBe(Math.min(b, x + y - first));
    }),
  );
});
it('breaks ties by id, rounds down in the account currency and leaves debt to the last goal', () => {
  const split = allocateGoals(
    [claim('b', money(1)), claim('a', money(1))],
    [
      pot('x', money(2, 'EUR'), 'b', 'a'),
      pot('y', money(-3), 'a', 'b'),
      pot('z', money(0), 'a', 'b'),
    ],
    table,
  );
  expect(split.get('a')!.get('x')!.toString()).toBe('0.33');
  expect(split.get('b')!.get('x')!.toString()).toBe('1.67');
  expect(split.get('b')!.get('y')!.toString()).toBe('-3');
});
it('does not guess at missing targets or exchange rates', () => {
  for (const [target, own, shared] of [
    [null, money(1), money(1)],
    [money(2), money(1, 'GBP'), money(1)],
    [money(2), money(1), money(1, 'GBP')],
  ] as const) {
    const split = allocateGoals(
      [claim('a', target), claim('b', money(2)), claim('c', money(2))],
      [pot('o', own, 'a'), pot('s', shared, 'a', 'b', 'c')],
      table,
    );
    for (const id of ['a', 'b', 'c']) expect(split.get(id)!.get('s')).toBeNull();
  }
});
const common = { id: 's', name: 'S', activeFrom: today, activeTo: null };
const source = {
  ...common,
  grossAmount: money(100, 'EUR'),
  taxRate: new Decimal('0.2'),
  commissionRate: new Decimal('0.1'),
  payDays: [],
  isPrimary: false,
  defaultAccountId: null,
};
const budget = { ...common, icon: null, monthlyLimit: money(20) };
const input = {
  today,
  table,
  display: currency('USD'),
  sources: [source],
  budgets: [budget],
  expenses: [],
};
it('uses the active plan and annual take-home amount, never an old value', () => {
  const expenses = { kind: 'expenses', months: 3 } as const;
  const income = { kind: 'income', sourceId: 's', percent: '12.5' } as const;
  expect(
    liveTarget(expenses, {
      ...input,
      expenses: [
        {
          ...common,
          categoryId: 'c',
          period: 'yearly',
          amount: money(120),
          billingDay: null,
          billingMonth: null,
          isEssential: true,
        },
      ],
    }),
  ).toEqual(money(90));
  expect(liveTarget(income, input)).toEqual(money(324));
  expect(liveTarget(income, { ...input, sources: [] })).toBe('source');
  expect(liveTarget(income, { ...input, sources: [{ ...source, activeTo: '2026-01-01' }] })).toBe(
    'source',
  );
  expect(liveTarget(expenses, { ...input, budgets: [] })).toBe('empty');
  for (const rule of [expenses, income])
    expect(liveTarget(rule, { ...input, display: currency('GBP') })).toBe('rate');
});
