import { describe, expect, it } from 'vitest';
import { CurrencyRegistry, Money, type Expense } from '@magermoney/domain';
import { expenseDate, chargeFrom } from '../src/modules/expenses/application/expense-schedule.js';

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
  return { expense };
};
const read = (over: Partial<Expense>, today = '2026-12-27', month = today) =>
  expenseDate(row('Test', over).expense, today, month);
const charge = (date: string) => ({ kind: 'charge', date });

describe('expenseDate', () => {
  it('labels the next payment even after the month turns', () => {
    expect(read({ billingDay: 1 })).toEqual(charge('2027-01-01'));
    expect(read({ billingDay: 27 })).toEqual(charge('2026-12-27'));
    expect(read({ billingDay: 28 })).toEqual(charge('2026-12-28'));
  });
  it('keeps every billing day in short months', () => {
    for (const today of ['2027-01-29', '2027-01-30', '2027-01-31', '2027-02-28', '2028-02-29'])
      for (let billingDay = 1; billingDay <= 31; billingDay++)
        expect(read({ billingDay }, today)?.kind, today + ' ' + billingDay).toBe('charge');
  });
  it('has no payment date without a full schedule', () => {
    expect(read({})).toBeUndefined();
    expect(read({ period: 'yearly', billingDay: 4 })).toBeUndefined();
    expect(read({ period: 'yearly', billingMonth: 4 })).toBeUndefined();
  });
  it('labels the end when no more payments are due', () => {
    expect(read({ billingDay: 5, activeTo: '2026-12-31' })).toEqual({
      kind: 'until',
      date: '2026-12-31',
    });
    expect(
      read({ period: 'yearly', billingDay: 15, billingMonth: 6, activeTo: '2027-03-01' }),
    ).toEqual({ kind: 'until', date: '2027-03-01' });
  });
  it('dates annual payments in, before and after the month being read', () => {
    const annual = { period: 'yearly', billingDay: 15, billingMonth: 3 } as const;
    expect(read(annual)).toEqual(charge('2027-03-15'));
    expect(read(annual, '2026-12-27', '2026-03-01')).toEqual(charge('2026-03-15'));
    expect(read(annual, '2026-12-27', '2026-01-01')).toEqual(charge('2027-03-15'));
    expect(read(annual, '2026-12-27', '2027-07-01')).toEqual(charge('2028-03-15'));
    expect(read({ ...annual, activeFrom: '2027-03-16' }, '2026-12-27', '2027-03-01')).toEqual(
      charge('2028-03-15'),
    );
  });
  it('reads another month by its own dates and distinguishes a first payment from an end', () => {
    const past = (over: Partial<Expense>) => read(over, '2026-12-27', '2026-11-01');
    expect(past({ billingDay: 31 })).toEqual(charge('2026-11-30'));
    expect(past({ billingDay: 3, activeFrom: '2026-11-20' })).toEqual({
      kind: 'firstCharge',
      date: '2026-12-03',
    });
    expect(past({ billingDay: 3, activeFrom: '2026-11-20', activeTo: '2026-11-30' })).toEqual({
      kind: 'until',
      date: '2026-11-30',
    });
  });
  it('dates a future expense from its start date', () => {
    for (const [e, date] of [
      [
        row('Tax', { period: 'yearly', billingDay: 1, billingMonth: 3, activeFrom: '2026-03-02' })
          .expense,
        '2027-03-01',
      ],
      [row('Internet', { billingDay: 5, activeFrom: '2026-03-14' }).expense, '2026-04-05'],
      [row('Cash', { activeFrom: '2026-04-01' }).expense, null],
    ] as const)
      expect(chargeFrom(e, e.activeFrom)).toBe(date);
  });
});
