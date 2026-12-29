import { describe, expect, it } from 'vitest';
import { CurrencyRegistry, Decimal, Money, RateTable } from '@magermoney/domain';
import type { ExpenseCategoryDto, ExpenseDto } from '@magermoney/contracts';
import { groupExpenses } from '../src/modules/expenses/application/expense-groups.js';

const reg = CurrencyRegistry.sample();
const table = new RateTable(
  '2026-09-17',
  [{ base: 'EUR', quote: 'USD', value: new Decimal('1.2'), date: '2026-09-17', source: 'api' }],
  reg,
);
const cats: ExpenseCategoryDto[] = [
  { id: 'c1', name: 'Housing', icon: null, sortOrder: 0 },
  { id: 'c2', name: 'Subscriptions', icon: null, sortOrder: 1 },
];
const exp = (over: Partial<ExpenseDto>): ExpenseDto => ({
  id: 'e',
  categoryId: 'c1',
  name: 'Rent',
  amount: '1000',
  currency: 'EUR',
  period: 'monthly',
  billingDay: null,
  billingMonth: null,
  isEssential: false,
  activeFrom: '2026-01-01',
  activeTo: null,
  ...over,
});

describe('groupExpenses', () => {
  it('groups active expenses by category with monthly totals in the display currency', () => {
    const g = groupExpenses(
      [
        exp({ id: 'a', isEssential: true }),
        exp({
          id: 'b',
          categoryId: 'c2',
          name: 'IDE',
          amount: '120',
          currency: 'USD',
          period: 'yearly',
        }),
        exp({ id: 'c', name: 'Old', activeTo: '2026-06-30' }),
      ],
      cats,
      table,
      reg,
      'USD',
      '2026-09-17',
    )!;
    expect(g.groups.map((x) => x.category.name)).toEqual(['Housing', 'Subscriptions']);
    expect(g.groups[0]?.total.round().toString()).toBe('1200');
    expect(g.groups[1]?.rows[0]?.monthly.toString()).toBe('10');
    expect(g.planned.round().toString()).toBe('1210');
    expect(g).not.toHaveProperty('essential');
    expect(g.groups[0]?.rows[0]?.expense).not.toHaveProperty('isEssential');
    expect(g.ended.map((e) => e.id)).toEqual(['c']);
  });

  it('holds an expense that starts later apart from the month being read', () => {
    const g = groupExpenses(
      [exp({ id: 'f', name: 'Future rent', activeFrom: '2026-12-01' })],
      cats,
      table,
      reg,
      'USD',
      '2026-09-17',
    )!;
    expect(g.groups).toEqual([]);
    expect(g.upcoming.map((r) => r.expense.id)).toEqual(['f']);
    expect(g.ended).toEqual([]);
    expect(g.planned.toString()).toBe('0');
  });

  it('reads the month it is given: the same plan pages back and forward', () => {
    const dtos = [
      exp({ id: 'now', name: 'Rent' }),
      exp({ id: 'later', name: 'Future rent', activeFrom: '2026-12-01' }),
      exp({ id: 'gone', name: 'Old gym', amount: '50', activeTo: '2026-06-30' }),
    ];
    const december = groupExpenses(dtos, cats, table, reg, 'USD', '2026-09-17', '2026-12-01')!;
    expect(december.groups[0]?.rows.map((r) => r.expense.id)).toEqual(['later', 'now']);
    expect(december.upcoming).toEqual([]);
    expect(december.planned.round().toString()).toBe('2400');

    const june = groupExpenses(dtos, cats, table, reg, 'USD', '2026-09-17', '2026-06-15')!;
    expect(june.groups[0]?.rows.map((r) => r.expense.id)).toEqual(['now', 'gone']);
    expect(june.ended).toEqual([]);
    expect(june.upcoming.map((r) => r.expense.id)).toEqual(['later']);
  });

  it('counts in the current month what is active today, whatever else the month has seen', () => {
    const dtos = [
      exp({ id: 'now', name: 'Rent' }),
      exp({ id: 'far', name: 'Camp', activeFrom: '2027-06-01' }),
      exp({ id: 'soon', name: 'Internet', amount: '40', activeFrom: '2026-09-18' }),
      exp({ id: 'over', name: 'Gym', amount: '50', activeTo: '2026-09-16' }),
      exp({ id: 'last', name: 'Pool', amount: '10', activeTo: '2026-09-17' }),
    ];
    const now = groupExpenses(dtos, cats, table, reg, 'USD', '2026-09-17')!;
    expect(now.groups[0]?.rows.map((r) => r.expense.id)).toEqual(['now', 'last']);
    expect(now.planned.round().toString()).toBe('1212');
    expect(now.upcoming.map((r) => r.expense.id)).toEqual(['soon', 'far']);
    expect(now.ended.map((e) => e.id)).toEqual(['over']);
    /* Read from outside, the month is all that was live in it. */
    const later = groupExpenses(dtos, cats, table, reg, 'USD', '2026-10-01', '2026-09-01')!;
    expect(later.planned.round().toString()).toBe('1320');
  });

  it('counts an expense in the month it ends in, and not in the one after', () => {
    const dtos = [exp({ id: 'gone', name: 'Gym', amount: '50', activeTo: '2026-06-30' })];
    expect(
      groupExpenses(dtos, cats, table, reg, 'USD', '2026-09-17', '2026-06-01')!.groups,
    ).toHaveLength(1);
    const july = groupExpenses(dtos, cats, table, reg, 'USD', '2026-09-17', '2026-07-01')!;
    expect(july.groups).toEqual([]);
    expect(july.ended.map((e) => e.id)).toEqual(['gone']);
  });

  it('lists what it cannot convert instead of dropping it', () => {
    const g = groupExpenses(
      [exp({ id: 'x', currency: 'BTC', amount: '1' })],
      cats,
      table,
      reg,
      'USD',
      '2026-09-17',
    )!;
    expect(g.unconvertible.map((e) => e.id)).toEqual(['x']);
    expect(g.planned.toString()).toBe('0');
  });

  it('is undefined until rates and the display currency exist', () => {
    expect(groupExpenses([], cats, undefined, reg, 'USD', '2026-09-17')).toBeUndefined();
    expect(groupExpenses([], cats, table, reg, 'XXX', '2026-09-17')).toBeUndefined();
  });
});

it('ranks categories and their items by converted monthly cost, with limits in the same whole', () => {
  const items = [
    exp({ name: 'Alpha', amount: '110', currency: 'USD' }),
    exp({ name: 'Zulu', amount: '1200', period: 'yearly' }),
    exp({ categoryId: 'c2', amount: '300' }),
  ];
  const budget = {
    id: 'b',
    name: 'Food',
    icon: null,
    monthlyLimit: Money.of('200', reg.get('USD')._unsafeUnwrap()),
    activeFrom: '2026-01-01',
    activeTo: null,
  };
  const read = (hidden: boolean, categories = cats) =>
    groupExpenses(items, categories, table, reg, 'USD', '2026-09-17', '2026-09-01', {
      budgets: [budget, { ...budget, id: 'later', activeFrom: '2026-09-19' }],
      hidden,
    })!;
  expect(read(false).planned.toString()).toBe('790');
  expect(read(false).groups.map((g) => g.category.id)).toEqual(['c2', 'c1', 'limits']);
  expect(read(false).groups[1]?.rows.map((r) => r.expense.name)).toEqual(['Zulu', 'Alpha']);
  expect(
    read(true)
      .groups.find((g) => g.category.id === 'c1')
      ?.rows.map((r) => r.expense.name),
  ).toEqual(['Alpha', 'Zulu']);
  expect(
    read(
      false,
      cats.map((c, i) => ({ ...c, sortOrder: 1000000 + i })),
    ).groups.map((g) => g.category.id),
  ).toEqual(['c1', 'c2', 'limits']);
});

it('puts a new small Essentials first even under the mask, then respects a reorder', () => {
  const rows = [
    exp({}),
    exp({ id: 's', categoryId: 'c2', amount: '1' }),
    exp({ id: 'e3', categoryId: 'c3', amount: '2000' }),
  ];
  const order = (position: number, hidden: boolean) =>
    groupExpenses(
      rows,
      [
        { ...cats[0]!, sortOrder: 1_000_000 },
        { ...cats[1]!, name: 'Обязательные', sortOrder: position },
        { id: 'c3', name: 'Прочее', sortOrder: 0, icon: null },
      ],
      table,
      reg,
      'USD',
      '2026-09-17',
      undefined,
      { hidden },
    )!.groups.map((g) => g.category.id);
  for (const hidden of [true, false]) {
    expect(order(999_999, hidden)).toEqual(['c2', 'c1', 'c3']);
    expect(order(1_000_001, hidden)).toEqual(['c1', 'c2', 'c3']);
  }
});
