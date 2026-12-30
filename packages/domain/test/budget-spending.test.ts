import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import {
  Decimal,
  Money,
  addDays,
  budgetPeriod,
  budgetSpending,
  isInBudgetPeriod,
  type Snapshot,
  type SpendUnderBudget,
} from '../src/index.js';
import { USD, budget, closed, legacy, m } from './support/plan.js';

/** The worked examples of docs/design/budget-spending.md. November is closed on 12 December. */
const november = closed({}, { takenOn: '2026-12-12', takenAt: '2026-12-12T09:00:00.000Z' });
const december = (takenOn: string, at = `${takenOn}T09:00:00.000Z`) =>
  closed({}, { id: 'dec', month: { year: 2026, month: 12 }, takenOn, takenAt: at });
const restaurants = budget('restaurants', m('300', 'EUR'));
const spend = (amount: string, spentOn: string, over: Partial<SpendUnderBudget> = {}) => ({
  budgetId: 'restaurants',
  budgetAmount: m(amount, 'EUR'),
  spentOn,
  createdAt: `${spentOn}T12:00:00.000Z`,
  ...over,
});
const of = (
  snapshots: readonly Snapshot[],
  today: string,
  spends: SpendUnderBudget[],
  b = restaurants,
) => {
  const s = budgetSpending(b, spends, budgetPeriod(snapshots, today))._unsafeUnwrap();
  return { recorded: `${s.recorded}`, left: `${s.left}`, over: s.over };
};

describe('the period of a Budget', () => {
  it('runs from the day after the close to the day the next one is due', () => {
    expect(budgetPeriod([legacy(), november], '2026-12-30')).toMatchObject({
      from: '2026-12-13',
      to: '2027-01-12',
      late: false,
    });
    expect(budgetPeriod([november], '2027-01-12').late).toBe(false);
  });

  it('is the calendar month until a month is closed in the app', () => {
    for (const none of [[], [legacy()]]) {
      const period = budgetPeriod(none, '2026-12-30');
      expect(period).toMatchObject({ from: '2026-12-01', to: '2026-12-31', late: false });
      const days = ['2026-11-30', '2026-12-01', '2026-12-31', '2027-01-01'];
      expect(days.map((d) => isInBudgetPeriod(spend('1', d), period))).toEqual([
        false,
        true,
        true,
        false,
      ]);
    }
  });

  it('G1: a late close leaves the limit as it was, and the Spends add up', () => {
    const food = budget('food', m('500', 'EUR'));
    const spends = [spend('300', '2026-12-20'), spend('240', '2027-01-28')].map((x) => ({
      ...x,
      budgetId: 'food',
    }));
    expect(budgetPeriod([november], '2027-01-29')).toMatchObject({ to: '2027-01-12', late: true });
    expect(of([november], '2027-01-29', spends, food)).toEqual({
      recorded: '540',
      left: '-40',
      over: true,
    });
  });

  it('G2: closing again moves the border, and the Spend goes to the month before', () => {
    const spends = [spend('18', '2027-01-14')];
    expect(of([november, december('2027-01-12')], '2027-01-15', spends).left).toBe('282');
    expect(of([november, december('2027-01-15')], '2027-01-15', spends).left).toBe('300');
    // The Spend itself is as it was: only the period has moved.
    expect(spends).toEqual([spend('18', '2027-01-14')]);
  });

  it('G3: a Spend of before the close belongs to that month, however late it is recorded', () => {
    const late = spend('18', '2027-01-11', { createdAt: '2027-01-14T12:00:00.000Z' });
    expect(of([november, december('2027-01-12')], '2027-01-14', [late])).toMatchObject({
      recorded: '0',
      left: '300',
    });
  });

  it('tells a Spend of the day of the close by the moment it was recorded', () => {
    const on = '2026-12-12';
    const left = (createdAt: string) =>
      of([november], '2026-12-30', [spend('18', on, { createdAt })]).left;
    expect(left('2026-12-12T08:59:59.999Z')).toBe('300');
    // What was there at the very moment of the close is a part of it.
    expect(left('2026-12-12T09:00:00.000Z')).toBe('300');
    expect(left('2026-12-12T09:00:00.001Z')).toBe('282');
  });

  it('takes a Spend of that day for a new one while nobody can say: less is left, not more', () => {
    const untold = closed({}, { takenOn: '2026-12-12', takenAt: undefined });
    expect(of([untold], '2026-12-30', [spend('18', '2026-12-12')]).left).toBe('282');
  });
});

describe('what is recorded under a Budget', () => {
  it('counts its own Spends of the period in its own currency', () => {
    const spends = [
      spend('100.10', '2026-12-13'),
      spend('63.67', '2026-12-30'),
      spend('5', '2026-12-11'),
      spend('7', '2026-12-20', { budgetId: 'taxi' }),
      spend('9', '2026-12-20', { budgetId: null, budgetAmount: null }),
    ];
    expect(of([november], '2026-12-30', spends)).toEqual({
      recorded: '163.77',
      left: '136.23',
      over: false,
    });
  });

  it('is not over a limit that is just used up', () => {
    expect(of([november], '2026-12-30', [spend('300', '2026-12-20')])).toMatchObject({
      left: '0',
      over: false,
    });
  });

  it('refuses a Spend in another currency than the Budget has now', () => {
    const old = spend('18', '2026-12-20', { budgetAmount: m('18', 'USD') });
    const result = budgetSpending(restaurants, [old], budgetPeriod([november], '2026-12-30'));
    expect(result._unsafeUnwrapErr().code).toBe('CURRENCY_MISMATCH');
  });

  it('puts every Spend in one period only, and loses no cent of it', () => {
    const cents = fc.integer({ min: 1, max: 10_000_000 });
    const day = fc.integer({ min: -40, max: 40 });
    fc.assert(
      fc.property(fc.array(fc.tuple(cents, day), { maxLength: 20 }), (list) => {
        const limit = Money.of('300', USD);
        const spends = list.map(([n, d]) => ({
          budgetId: 'b',
          budgetAmount: Money.of(new Decimal(n).div(100), USD),
          spentOn: addDays('2026-12-12', d),
          createdAt: '2026-12-30T12:00:00.000Z',
        }));
        const period = budgetPeriod([november], '2026-12-30');
        const { recorded, left } = budgetSpending(
          budget('b', limit),
          spends,
          period,
        )._unsafeUnwrap();
        const inside = list.reduce((sum, [n, d]) => (d >= 0 ? sum + BigInt(n) : sum), 0n);
        expect(recorded.amount.times(100).toFixed()).toBe(inside.toString());
        expect(recorded.add(left)._unsafeUnwrap().amount.eq(limit.amount)).toBe(true);
      }),
    );
  });
});
