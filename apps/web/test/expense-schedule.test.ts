import { describe, expect, it } from 'vitest';
import { CurrencyRegistry, Money, monthlyAmount, type Expense } from '@magermoney/domain';
import { scheduleExpenses } from '../src/modules/expenses/application/expense-schedule.js';

const EUR = CurrencyRegistry.sample().get('EUR')._unsafeUnwrap();
const row = (name: string, over: Partial<Expense> = {}) => {
  const expense: Expense = {
    id: name,
    categoryId: 'c',
    name,
    amount: Money.of('120', EUR),
    period: 'monthly',
    billingDay: null,
    billingMonth: null,
    isEssential: false,
    activeFrom: '2020-01-01',
    activeTo: null,
    ...over,
  };
  return { expense, monthly: monthlyAmount(expense) };
};
type Row = ReturnType<typeof row>;
const names = (rows: readonly { expense: Expense }[]) => rows.map((r) => r.expense.name);
const read = (rows: Row[], today = '2026-12-27', month = today, starting: Expense[] = []) => {
  const s = scheduleExpenses(rows, starting, { today, month });
  return {
    days: s.days.map((d) => [d.date, ...names(d.rows)]),
    yearly: s.yearly.map((y) => [y.expense.name, y.next]),
    undated: names(s.undated),
    done: names(s.done),
    later: s.later.map((e) => e.name),
  };
};

describe('scheduleExpenses', () => {
  it('stands every monthly expense once, on the day it is charged next', () => {
    const { days } = read([
      row('Rent', { billingDay: 1 }),
      row('Cloud', { billingDay: 28 }),
      row('Phone', { billingDay: 27 }),
      row('Music', { billingDay: 28 }),
    ]);
    expect(days).toEqual([
      ['2026-12-27', 'Phone'],
      ['2026-12-28', 'Cloud', 'Music'],
      ['2027-01-01', 'Rent'],
    ]);
  });

  it('loses none of them in a short month, whatever the day', () => {
    for (const today of ['2027-01-29', '2027-01-30', '2027-01-31', '2027-02-28', '2028-02-29'])
      for (let day = 1; day <= 31; day++)
        expect(
          read([row('Rent', { billingDay: day })], today).days,
          `${today}, ${day}`,
        ).toHaveLength(1);
  });

  it('puts a yearly charge among the days once it is near, and says when it comes while it is not', () => {
    const near = row('Domain', { period: 'yearly', billingDay: 15, billingMonth: 1 });
    const far = row('Insurance', { period: 'yearly', billingDay: 15, billingMonth: 3 });
    const unknown = row('Club', { period: 'yearly' });
    const got = read([near, far, unknown]);
    expect(got.days).toEqual([['2027-01-15', 'Domain']]);
    expect(got.yearly).toEqual([
      ['Insurance', '2027-03-15'],
      ['Club', null],
    ]);
  });

  it('keeps what has no day, and what was charged for the last time', () => {
    const got = read([row('Cash'), row('Old gym', { billingDay: 5, activeTo: '2026-12-31' })]);
    expect(got).toMatchObject({ days: [], undated: ['Cash'], done: ['Old gym'] });
  });

  it('has an expense that starts within the month ahead on its first day, and leaves the rest for later', () => {
    const soon = row('New rent', { billingDay: 1, activeFrom: '2027-01-01' }).expense;
    const far = row('School', { billingDay: 1, activeFrom: '2027-09-01' }).expense;
    const got = read([], '2026-12-27', '2026-12-27', [soon, far]);
    expect(got.days).toEqual([['2027-01-01', 'New rent']]);
    expect(got.later).toEqual(['School']);
  });

  it('reads another month by its own days, past or coming', () => {
    const rows = [
      row('Rent', { billingDay: 1 }),
      row('Hosting', { billingDay: 31 }),
      row('Insurance', { period: 'yearly', billingDay: 15, billingMonth: 3 }),
      row('Tax', { period: 'yearly', billingDay: 10, billingMonth: 11 }),
      row('Late start', { billingDay: 3, activeFrom: '2026-11-20' }),
    ];
    const later = row('School', { billingDay: 1, activeFrom: '2026-12-01' }).expense;
    const got = read(rows, '2026-12-27', '2026-11-01', [later]);
    expect(got.days).toEqual([
      ['2026-11-01', 'Rent'],
      ['2026-11-10', 'Tax'],
      ['2026-11-30', 'Hosting'],
    ]);
    expect(got.yearly).toEqual([['Insurance', '2027-03-15']]);
    expect(got.done).toEqual(['Late start']);
    expect(got.later).toEqual(['School']);
  });
});
