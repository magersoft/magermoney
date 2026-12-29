import { expect, it } from 'vitest';
import {
  CurrencyRegistry,
  Decimal,
  RateTable,
  addDays,
  monthPlan,
  upcomingEvents,
} from '@magermoney/domain';
import type { BudgetDto, ExpenseDto, IncomeSourceDto } from '@magermoney/contracts';
import { summariseBudgets } from '../src/modules/budgets/application/budget-summary.js';
import { toBudget } from '../src/modules/budgets/domain/mappers.js';
import { groupExpenses } from '../src/modules/expenses/application/expense-groups.js';
import { scheduleExpenses } from '../src/modules/expenses/application/expense-schedule.js';
import { sharesOf } from '../src/modules/expenses/ui/shares.js';
import { toExpense } from '../src/modules/expenses/domain/mappers.js';
import { groupIncome } from '../src/modules/income/application/income-groups.js';
import { toIncomeSource } from '../src/modules/income/domain/mappers.js';
import { sourceDto } from './fixtures/income.js';

/**
 * The Plan's ledgers and the figure of what is left (which Home shows as well)
 * count by one rule: what is active today. Each has its own code for it, so
 * they are set against each other over a few hundred made-up plans.
 */
const reg = CurrencyRegistry.sample();
const display = reg.get('EUR')._unsafeUnwrap();
const table = new RateTable(
  '2026-09-17',
  [{ base: 'EUR', quote: 'USD', value: new Decimal('1.2'), date: '2026-09-17', source: 'api' }],
  reg,
);

/** The same plans on every run. */
let seed = 139;
const random = (below: number) => (seed = (seed * 48271) % 2147483647) % below;
const pick = <T>(of: readonly T[]) => of[random(of.length)]!;

/** Begins and ends around today, on the very day too. */
function period(today: string) {
  const activeFrom = addDays(today, pick([-400, -40, -3, -1, 0, 0, 1, 2, 20, 90]));
  return {
    activeFrom,
    activeTo: random(2) ? null : addDays(activeFrom, pick([0, 1, 3, 40, 500])),
  };
}
/* The bitcoin has no rate: it is left out of both sides. */
const money = () => ({
  amount: String(random(200_000) / 100),
  currency: pick(['EUR', 'USD', 'BTC']),
});

it('the expenses and the budgets come to what stands under the remainder, the income to its income', () => {
  for (let run = 0; run < 400; run++) {
    const today = pick(['2026-03-01', '2026-03-31', '2026-12-27', '2028-02-29']);
    const some = <T>(make: (id: string) => T) =>
      Array.from({ length: random(5) }, (_, i) => make(String(i)));
    const expenses = some<ExpenseDto>((id) => ({
      id,
      categoryId: id,
      name: id,
      ...money(),
      period: pick(['monthly', 'yearly'] as const),
      billingDay: null,
      billingMonth: null,
      isEssential: random(2) === 1,
      ...period(today),
    }));
    const budgets = some<BudgetDto>((id) => {
      const { amount: monthlyLimit, currency } = money();
      return { id, name: id, icon: null, monthlyLimit, currency, ...period(today) };
    });
    const sources = some<IncomeSourceDto>((id) => {
      const { amount: grossAmount, currency } = money();
      return { ...sourceDto, id, grossAmount, currency, ...period(today) };
    });
    const plan = monthPlan({
      sources: sources.map((s) => toIncomeSource(s, reg)),
      expenses: expenses.map((e) => toExpense(e, reg)),
      budgets: budgets.map((b) => toBudget(b, reg)),
      table,
      display,
      today,
    });
    const spent = groupExpenses(expenses, [], table, reg, 'EUR', today)!;
    const combined = groupExpenses(
      expenses,
      expenses.map(({ categoryId: id }) => ({ id, name: id, icon: null, sortOrder: 0 })),
      table,
      reg,
      'EUR',
      today,
      today,
      {
        budgets: budgets.map((b) => toBudget(b, reg)),
      },
    )!;
    expect(combined.planned.round().toString()).toBe(plan.plannedOutgo.round().toString());
    const visible = sharesOf(combined.groups, combined.planned, false, 'Limits');
    expect(
      visible
        .reduce((sum, g) => sum.plus(g.shown.amount), new Decimal(0))
        .eq(plan.plannedOutgo.round().amount),
    ).toBe(true);
    for (const g of visible)
      expect(g.share).toBe(
        combined.planned.isZero() ? 0 : g.total.amount.div(combined.planned.amount).toNumber(),
      );
    const hidden = sharesOf(combined.groups, combined.planned, true, 'Limits');
    for (const g of hidden) {
      expect(g.shown).toBe(g.total);
      expect(g.share).toBe(0);
    }
    const limits = summariseBudgets(budgets, table, reg, 'EUR', today)!;
    const income = groupIncome(sources, table, reg, 'EUR', today)!;
    const said = `run ${run}, ${today}`;
    expect(spent.planned.add(limits.total)._unsafeUnwrap().round().toString(), said).toBe(
      plan.plannedOutgo.round().toString(),
    );
    expect(spent.essential.round().toString(), said).toBe(plan.essential.round().toString());
    expect(income.net.round().toString(), said).toBe(plan.netIncome.round().toString());
    /* And nothing is lost: every record is in exactly one of the lists. */
    expect(
      spent.groups.flatMap((g) => g.rows).length + spent.upcoming.length + spent.ended.length,
    ).toBe(expenses.length);
    expect(limits.active.length + limits.later.length + limits.ended.length).toBe(budgets.length);
    expect(
      income.groups.flatMap((g) => g.rows).length + income.later.length + income.ended.length,
    ).toBe(sources.length);
  }
});

it('the Plan and Home name the same charges as the next ones, and the Plan names each expense once', () => {
  let begun = 0;
  for (let run = 0; run < 400; run++) {
    const today = pick(['2026-03-01', '2026-03-31', '2026-12-27', '2028-02-29']);
    const expenses = Array.from({ length: 1 + random(5) }, (_, i): ExpenseDto => {
      const yearly = random(4) === 0;
      return {
        id: String(i),
        categoryId: 'c',
        name: String(i),
        ...money(),
        period: yearly ? 'yearly' : 'monthly',
        billingDay: random(6) ? 1 + random(31) : null,
        billingMonth: yearly ? 1 + random(12) : null,
        isEssential: false,
        ...period(today),
      };
    });
    const home = upcomingEvents({
      sources: [],
      expenses: expenses.map((e) => toExpense(e, reg)),
      today,
    });
    const model = groupExpenses(expenses, [], table, reg, 'EUR', today)!;
    const plan = scheduleExpenses(
      model.groups.flatMap((g) => g.rows),
      model.upcoming,
      { today, month: today },
    );
    const said = `run ${run}, ${today}`;
    const next = home.filter((e) => e.date === home[0]?.date);
    if (next.length > 0)
      expect([plan.days[0]?.date, plan.days[0]?.rows.map((r) => r.expense.id)], said).toEqual([
        next[0]?.date,
        next.map((e) => e.refId),
      ]);
    begun += next.filter((e) => expenses[Number(e.refId)]!.activeFrom > today).length;
    const { days, yearly, undated, first, done, later } = plan;
    const shown = [
      ...days.flatMap((d) => d.rows),
      ...yearly,
      ...undated,
      ...first,
      ...done,
      ...later,
    ];
    expect(shown.map((r) => r.expense.id).sort(), said).toEqual(
      expenses.filter((e) => !model.ended.some((x) => x.id === e.id)).map((e) => e.id),
    );
  }
  /* The plans hold the case this is about: the next charge is of what has not started. */
  expect(begun).toBeGreaterThan(20);
});
