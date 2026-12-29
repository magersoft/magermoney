import { expect, it } from 'vitest';
import fc from 'fast-check';
import {
  CurrencyRegistry,
  Decimal,
  Money,
  RateTable,
  allocateGoals,
  goalProgress,
  goalReached,
  goalOutlook,
  type Account,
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
    [money(2), money(1, 'GEL'), money(1)],
    [money(2), money(1), money(1, 'GEL')],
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
    expect(liveTarget(rule, { ...input, display: currency('GEL') })).toBe('rate');
});

it('protects the next claimant for every choice of account ids', () => {
  fc.assert(
    fc.property(fc.uuid(), fc.uuid(), (x, y) => {
      fc.pre(x !== y);
      const shares = allocateGoals(
        ['a', 'b', 'c'].map((id, i) => claim(id, money(100), i)),
        [pot(x, money(100), 'a', 'b'), pot(y, money(100), 'a', 'c')],
        table,
      );
      expect(shares.get('b')!.get(x)).toEqual(money(100));
    }),
  );
});
it('reaches the target with surplus at arbitrary exchange rates without inventing overfunding', () => {
  fc.assert(
    fc.property(
      fc.integer({ min: 1, max: 999999 }),
      fc.integer({ min: 1, max: 99999 }),
      (rate, amount) => {
        const rates = new RateTable(
          today,
          [
            {
              base: 'EUR',
              quote: 'USD',
              value: new Decimal(rate).div(10000),
              date: today,
              source: 'api',
            },
          ],
          registry,
        );
        const a = claim('a', money(amount));
        const split = allocateGoals(
          [a, claim('b', money(1), 1)],
          [pot('s', money('10000000000', 'EUR'), 'a', 'b')],
          rates,
        );
        const parts = split.get('a')!;
        const goal = {
          ...a,
          target: money(amount),
          name: 'A',
          icon: null,
          color: null,
          targetDate: null,
          achievedAt: null,
          archivedAt: null,
        };
        const progress = goalProgress(
          goal,
          [{ id: 's', balance: parts.get('s')!, archived: false } as Account],
          rates,
          [],
          parts.rounding,
        );
        expect(goalReached(progress)).toBe(true);
        expect(goalOutlook(goal, progress, 1, null, today)).toEqual({
          kind: 'reached',
          over: money(0),
        });
      },
    ),
  );
});
it('keeps annual amounts exact and distinguishes future and separate sources', () => {
  const yearly = {
    ...common,
    period: 'yearly' as const,
    amount: money(100),
    categoryId: 'c',
    billingDay: null,
    billingMonth: null,
    isEssential: true,
  };
  expect(
    liveTarget({ kind: 'expenses', months: 12 }, { ...input, budgets: [], expenses: [yearly] }),
  ).toEqual(money(100));
  const rule = { kind: 'income' as const, percent: '10', sourceId: 's' };
  expect(liveTarget(rule, { ...input, sources: [{ ...source, separate: true }] })).toBe('separate');
  expect(liveTarget(rule, { ...input, sources: [{ ...source, activeFrom: '2027-01-01' }] })).toBe(
    'future',
  );
});
it('names the earlier blocker but leaves a fully covered middle share at zero', () => {
  const split = allocateGoals(
    [claim('a', null), claim('b', money(1), 1), claim('c', money(1), 2)],
    [pot('x', money(3), 'a', 'b', 'c'), pot('y', money(1), 'b')],
    table,
  );
  expect(split.get('b')!.get('x')).toEqual(money(0));
  expect(split.get('c')!.blockedBy).toBe('a');
  expect(
    liveTarget(
      { kind: 'expenses', months: 1 },
      {
        ...input,
        expenses: [
          {
            ...common,
            period: 'monthly',
            amount: money(10),
            categoryId: 'c',
            billingDay: null,
            billingMonth: null,
            isEssential: true,
          },
        ],
      },
    ),
  ).toEqual(money(30));
});

it('uses a strict account unit even when the shared account is exhausted', () => {
  for (const [amount, reached] of [
    ['3.02', true],
    ['3.03', false],
  ] as const) {
    const goal = {
      ...claim('a', money(amount)),
      target: money(amount),
      name: 'A',
      icon: null,
      color: null,
      targetDate: null,
      achievedAt: null,
      archivedAt: null,
    };
    const split = allocateGoals(
      [goal, claim('b', money(1), 1)],
      [pot('s', money(1, 'EUR'), 'a', 'b')],
      table,
    ).get('a')!;
    const progress = goalProgress(
      goal,
      [{ id: 's', archived: false, balance: split.get('s')! } as Account],
      table,
      [],
      split.rounding,
    );
    expect(goalReached(progress)).toBe(reached);
  }
});
it('assigns the last share even if that goal cannot price the account unit', () => {
  const split = allocateGoals(
    [claim('a', money(1, 'GEL')), claim('b', money(1), 1)],
    [pot('x', money(10, 'GEL'), 'a', 'b')],
    table,
  );
  expect(split.get('b')!.get('x')).toEqual(money(9, 'GEL'));
  expect(split.get('b')!.rounding).toBeUndefined();
});
