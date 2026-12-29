import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import { Decimal, Money, addDays, planProgress, type PlanProgressInput } from '../src/index.js';
import {
  CLOSED_ON,
  USD,
  account,
  budget,
  c,
  closed,
  expense,
  inflow,
  source,
  tableOf,
} from './support/plan.js';

const money = fc
  .tuple(fc.integer({ min: 0, max: 500_000 }), fc.constantFrom('USD', 'EUR', 'RUB'))
  .map(([n, code]) => Money.of(new Decimal(n).div(100), c(code)));
const dollars = fc
  .integer({ min: 0, max: 1_000_000 })
  .map((n) => Money.of(new Decimal(n).div(100), USD));
/** Days from the close: into the period, over its end, and before and after for a start or an end. */
const offset = fc.integer({ min: -20, max: 40 });

const world: fc.Arbitrary<PlanProgressInput> = fc
  .record({
    before: fc.array(dollars, { minLength: 3, maxLength: 3 }),
    now: fc.array(dollars, { minLength: 3, maxLength: 3 }),
    today: fc.integer({ min: 0, max: 36 }),
    ages: fc.array(fc.integer({ min: 0, max: 32 }), { minLength: 3, maxLength: 3 }),
    spending: fc.array(fc.boolean(), { minLength: 3, maxLength: 3 }),
    expenses: fc.array(
      fc.record({
        amount: money,
        yearly: fc.boolean(),
        day: fc.option(fc.integer({ min: 1, max: 31 })),
        month: fc.option(fc.integer({ min: 1, max: 12 })),
        starts: offset,
        ends: fc.option(offset),
      }),
      { maxLength: 6 },
    ),
    limits: fc.array(money, { maxLength: 3 }),
    pay: fc.option(fc.integer({ min: 1, max: 31 })),
    received: fc.option(fc.tuple(dollars, fc.integer({ min: -5, max: 31 }))),
  })
  .map((w) => {
    const today = addDays(CLOSED_ON, w.today);
    return {
      snapshots: [closed(Object.fromEntries(w.before.map((x, i) => [`a${i}`, x])))],
      accounts: w.now.map((x, i) =>
        account(`a${i}`, x, { isSpending: w.spending[i]!, updatedOn: addDays(today, -w.ages[i]!) }),
      ),
      transfers: [],
      inflows: w.received ? [inflow('pay', w.received[0], addDays(CLOSED_ON, w.received[1]))] : [],
      sources: w.pay ? [source({ payDays: [w.pay], defaultAccountId: 'a0' })] : [],
      assets: [],
      expenses: w.expenses.map((e, i) =>
        expense(`e${i}`, e.amount, {
          period: e.yearly ? 'yearly' : 'monthly',
          billingDay: e.day,
          billingMonth: e.yearly ? e.month : null,
          activeFrom: addDays(CLOSED_ON, e.starts),
          activeTo: e.ends === null ? null : addDays(CLOSED_ON, Math.max(e.starts, e.ends)),
        }),
      ),
      budgets: w.limits.map((x, i) => budget(`b${i}`, x)),
      table: tableOf(),
      display: USD,
      today,
      oldAfter: 30,
    };
  });

describe('planProgress properties', () => {
  /* Real counting: a busy runner takes most of the usual five seconds for it. */
  it('promises nothing the plan or the Accounts do not have', () => {
    let facts = 0;
    fc.assert(
      fc.property(world, (input) => {
        const p = planProgress(input);
        if (p.kind === 'no-plan') return;
        if (p.kind === 'plan') {
          expect(p.charges.add(p.free)._unsafeUnwrap().toString()).toBe(p.plan.toString());
          if (p.why.code === 'late-close') expect(p.closable).not.toBeNull();
          return;
        }
        facts += 1;
        // The parts are the plan, to the rounding of the last of forty digits.
        const parts = [p.outflows, p.ahead, p.reserve, p.left].reduce(
          (sum, x) => sum.plus(x.amount),
          new Decimal(0),
        );
        expect(parts.minus(p.plan.amount).abs().toNumber()).toBeLessThan(1e-9);
        for (const x of [p.outflows, p.ahead, p.reserve, p.yearlyDue, p.expected])
          expect(x.amount.gte(0)).toBe(true);
        expect(p.expected.amount.lte(p.plan.amount)).toBe(true);
        expect(p.status === 'over').toBe(p.left.isNegative());

        const spendable = input.accounts.filter((a) => a.isSpending);
        expect(p.room === null).toBe(spendable.length === 0);
        expect(p.free.amount.lte(p.left.amount)).toBe(true);
        if (p.room) {
          const onHand = spendable.reduce((sum, a) => sum.plus(a.balance.amount), new Decimal(0));
          expect(p.free.amount.lte(p.room.amount)).toBe(true);
          expect(p.room.amount.lte(onHand)).toBe(true);
        }
        if (p.perDay) expect(p.perDay.amount.lte(p.free.amount.plus('0.005'))).toBe(true);
        expect(p.asOf <= input.today && input.today <= p.period.to).toBe(true);
      }),
      { numRuns: 1_000 },
    );
    // The property is about facts, so enough of the worlds have to come to one.
    expect(facts).toBeGreaterThan(50);
  }, 30_000);

  it('the pace of the plan never goes back as the days pass', () => {
    fc.assert(
      fc.property(world, fc.integer({ min: 0, max: 30 }), (input, day) => {
        const on = (n: number) => {
          const today = addDays(CLOSED_ON, n);
          const p = planProgress({
            ...input,
            today,
            // Active throughout, nothing spent: only the day moves.
            expenses: input.expenses.map((e) => ({
              ...e,
              activeFrom: '2025-01-01',
              activeTo: null,
            })),
            accounts: [account('a0', Money.zero(USD), { updatedOn: today })],
            snapshots: [closed({ a0: Money.zero(USD) })],
            inflows: [],
            sources: [],
          });
          return p.kind === 'fact' ? p.expected.amount : null;
        };
        const before = on(day);
        const after = on(day + 1);
        if (before === null || after === null) {
          expect(before).toBe(after);
          return;
        }
        expect(after.gte(before)).toBe(true);
      }),
    );
  });
});
