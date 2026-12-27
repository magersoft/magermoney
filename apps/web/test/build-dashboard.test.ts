import { describe, expect, it } from 'vitest';
import {
  CurrencyRegistry,
  Decimal,
  Money,
  RateHistory,
  RateTable,
  type Budget,
  type Expense,
  type IncomeSource,
  type Inflow,
} from '@magermoney/domain';
import { buildDashboard } from '../src/modules/dashboard/application/build-dashboard.js';

const reg = CurrencyRegistry.sample();
const USD = reg.get('USD')._unsafeUnwrap();
const EUR = reg.get('EUR')._unsafeUnwrap();
const table = new RateTable(
  '2026-09-17',
  [{ base: 'EUR', quote: 'USD', value: new Decimal('1.2'), date: '2026-09-17', source: 'api' }],
  reg,
);
/* The same rate, in force since before any receipt here: converting by day changes nothing. */
const history = new RateHistory(
  [{ base: 'EUR', quote: 'USD', value: new Decimal('1.2'), date: '2026-08-01', source: 'api' }],
  reg,
);
const source = (over: Partial<IncomeSource> = {}): IncomeSource => ({
  id: 's1',
  name: 'Job',
  grossAmount: Money.of('3000', USD),
  taxRate: new Decimal(0),
  commissionRate: new Decimal(0),
  payDays: [10, 25],
  isPrimary: true,
  defaultAccountId: null,
  activeFrom: '2026-01-01',
  activeTo: null,
  ...over,
});
const expense = (over: Partial<Expense> = {}): Expense => ({
  id: 'e1',
  categoryId: 'c',
  name: 'Rent',
  amount: Money.of('1000', EUR),
  period: 'monthly',
  billingDay: 5,
  billingMonth: null,
  isEssential: true,
  activeFrom: '2026-01-01',
  activeTo: null,
  ...over,
});
const budget: Budget = {
  id: 'b1',
  name: 'Groceries',
  icon: null,
  monthlyLimit: Money.of('300', USD),
  activeFrom: '2026-01-01',
  activeTo: null,
};
const inflow: Inflow = {
  id: 'i1',
  incomeSourceId: 's1',
  amount: Money.of('1500', USD),
  receivedOn: '2026-09-10',
  realisedRateToUsd: null,
  accountId: null,
  creditedAmount: null,
  note: null,
};
/** The month before: what the tiles measure this month against. */
const lastMonthInflow: Inflow = {
  ...inflow,
  id: 'i0',
  amount: Money.of('1000', USD),
  receivedOn: '2026-08-12',
};
const capital = {
  total: Money.of('5000', USD),
  availableUntilPayday: Money.of('800', USD),
  unconvertible: [],
  unwritten: 0,
  groups: [],
  archived: [],
};
const input = (over: object = {}) => ({
  capital,
  assets: [],
  sources: [source()],
  expenses: [
    expense(),
    expense({
      id: 'e2',
      name: 'Gym',
      amount: Money.of('30', USD),
      billingDay: null,
      isEssential: false,
    }),
  ],
  budgets: [budget],
  inflows: [inflow],
  table,
  history,
  registry: reg,
  display: 'USD',
  today: '2026-09-17',
  savings: [],
  ...over,
});
const saved = (month: number, amount: string | null, incomplete = false, withRates = false) => ({
  withRates,
  month: { year: 2026, month },
  saved: amount === null ? null : Money.of(amount, USD),
  incomplete,
});

describe('buildDashboard', () => {
  it('counts the days to the primary source payday and what that leaves per day', () => {
    const d = buildDashboard(input())!;
    expect(d.payday.date).toBe('2026-09-25');
    expect(d.payday.days).toBe(8);
    expect(d.payday.perDay?.toString()).toBe('100');
  });

  it('has no payday without a primary source with pay days', () => {
    const d = buildDashboard(input({ sources: [source({ payDays: [] })] }))!;
    expect(d.payday).toEqual({ date: null, days: null, perDay: null });
  });

  it('plans the month in the display currency', () => {
    const d = buildDashboard(input())!;
    expect(d.plan.netIncome.round().toString()).toBe('3000');
    expect(d.plan.plannedOutgo.round().toString()).toBe('1530');
    expect(d.plan.essential.round().toString()).toBe('1200');
    expect(d.plan.remainder.round().toString()).toBe('1470');
  });

  it('sets received against expected for the current month', () => {
    const row = buildDashboard(input())!.inflows.rows[0]!;
    expect(row.received.round().toString()).toBe('1500');
    expect(row.expected.round().toString()).toBe('3000');
  });

  it('sets this month against the one before it, on both tiles', () => {
    const d = buildDashboard(input({ inflows: [inflow, lastMonthInflow] }))!;
    expect(d.stats.income.amount.round().toString()).toBe('1500');
    expect(d.stats.income.previous!.round().toString()).toBe('1000');
    // Nothing started or ended between the two months, so the plan did not move.
    expect(d.stats.outgo.amount.round().toString()).toBe('1530');
    expect(d.stats.outgo.previous!.round().toString()).toBe('1530');
  });

  it('reads an obligation that started this month as the plan growing', () => {
    const d = buildDashboard(
      input({
        expenses: [expense(), expense({ id: 'e3', name: 'Coworking', activeFrom: '2026-09-01' })],
      }),
    )!;
    expect(d.stats.outgo.previous!.round().toString()).toBe('1500');
    expect(d.stats.outgo.amount.round().toString()).toBe('2700');
  });

  it('has nothing to set beside when the month before held nothing', () => {
    const d = buildDashboard(input({ inflows: [inflow] }))!;
    expect(d.stats.income.previous).toBeNull();
  });

  it('groups upcoming events by date and counts expenses that have no date', () => {
    const d = buildDashboard(input())!;
    expect(d.upcoming[0]?.date).toBe('2026-09-25');
    expect(d.upcoming[0]?.events[0]?.kind).toBe('payout');
    expect(
      d.upcoming.some((g) => g.date === '2026-10-05' && g.events.some((e) => e.name === 'Rent')),
    ).toBe(true);
    expect([...d.upcoming.map((g) => g.date)]).toEqual([...d.upcoming.map((g) => g.date)].sort());
    expect(d.undatedExpenses).toBe(1);
  });

  it("names a source the day's rates cannot price, so its empty row is explained", () => {
    const RUB = reg.get('RUB')._unsafeUnwrap();
    const d = buildDashboard(
      input({
        sources: [
          source(),
          source({
            id: 's2',
            name: 'Lessons',
            grossAmount: Money.of('50000', RUB),
            isPrimary: false,
          }),
        ],
      }),
    )!;
    expect(d.inflows.unconvertible.map((r) => r.name)).toEqual(['Lessons']);
    expect(d.inflows.rows.find((r) => r.sourceId === 's2')?.expected.toString()).toBe('0');
  });

  it('says what is missing, so each block can show its empty state', () => {
    const d = buildDashboard(input({ sources: [], expenses: [], budgets: [], inflows: [] }))!;
    expect(d.has).toEqual({ sources: false, outgo: false });
    expect(d.upcoming).toEqual([]);
  });

  it('is undefined until capital, rates and the display currency exist', () => {
    expect(buildDashboard(input({ capital: undefined }))).toBeUndefined();
    expect(buildDashboard(input({ table: undefined }))).toBeUndefined();
    expect(buildDashboard(input({ display: 'XXX' }))).toBeUndefined();
  });

  describe('the savings tile', () => {
    it('does not set what was put aside beside a change with the rate moves in it', () => {
      const mixed = buildDashboard(
        input({ savings: [saved(7, '1000', false, true), saved(8, '500')] }),
      )!.stats.saved!;
      expect(mixed.withRates).toBe(false);
      expect(mixed.previous).toBeNull();
      const alike = buildDashboard(
        input({ savings: [saved(7, '1000', false, true), saved(8, '500', false, true)] }),
      )!.stats.saved!;
      expect(alike.withRates).toBe(true);
      expect(alike.previous?.amount.toString()).toContain('1000');
    });

    it('is not there before a month has a Saved', () => {
      expect(buildDashboard(input())!.stats.saved).toBeNull();
      expect(buildDashboard(input({ savings: [saved(8, null)] }))!.stats.saved).toBeNull();
    });

    it('sets the latest month with a Saved against the month before it', () => {
      const tile = buildDashboard(input({ savings: [saved(7, '1000'), saved(8, '500')] }))!.stats
        .saved!;
      expect(tile.month).toEqual({ year: 2026, month: 8 });
      expect(tile.amount.toString()).toBe('500');
      expect(tile.previous?.amount.toString()).toBe('1000');
      expect(tile.previous?.month).toEqual({ year: 2026, month: 7 });
    });

    it('says when the month leaves accounts out, and compares no part of a month with a whole one', () => {
      const partNow = buildDashboard(input({ savings: [saved(7, '1000'), saved(8, '500', true)] }))!
        .stats.saved!;
      expect(partNow.incomplete).toBe(true);
      expect(partNow.previous).toBeNull();
      const partBefore = buildDashboard(
        input({ savings: [saved(7, '1000', true), saved(8, '500')] }),
      )!.stats.saved!;
      expect(partBefore.incomplete).toBe(false);
      expect(partBefore.previous).toBeNull();
    });

    it('passes over a last month it cannot show, and has no change for a month with nothing before it', () => {
      const tile = buildDashboard(
        input({ savings: [saved(6, null), saved(7, '800'), saved(8, null)] }),
      )!.stats.saved!;
      expect(tile.month).toEqual({ year: 2026, month: 7 });
      expect(tile.previous).toBeNull();
    });
  });
});
