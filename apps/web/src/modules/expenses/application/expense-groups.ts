import type { ExpenseCategoryDto, ExpenseDto } from '@magermoney/contracts';
import {
  Money,
  firstOfMonth,
  isActiveWithin,
  lastOfMonth,
  monthlyAmount,
  type Budget,
  type CurrencyRegistry,
  type Expense,
  type IsoDate,
  type RateTable,
} from '@magermoney/domain';
import { toExpense } from '../domain/mappers';

export interface ExpenseRowModel {
  expense: Expense;
  /** Monthly-normalised, in the expense's own currency. */
  monthly: Money;
}
export interface ExpenseGroup {
  category: ExpenseCategoryDto;
  rows: ExpenseRowModel[];
  limits: Budget[];
  /** Monthly total of the group in the display currency. */
  total: Money;
  /** At least one of its expenses has a rate. Without any the total is a zero nobody counted. */
  priced: boolean;
}
export interface ExpenseGroups {
  groups: ExpenseGroup[];
  planned: Money;
  essential: Money;
  /** Over by what is being read: by today, or by the month another one starts with. */
  ended: Expense[];
  /** Not started by then, the nearest first. In no total. */
  upcoming: ExpenseRowModel[];
  unconvertible: (Expense | Budget)[];
}

/** Older servers numbered new categories by list length. Only an explicit
 * reorder opts into fixed ranks. Other categories follow these, by cost. */
export const MANUAL_ORDER = 1_000_000;
export const fixedRank = (category: ExpenseCategoryDto) =>
  category.sortOrder >= MANUAL_ORDER ? category.sortOrder : Infinity;

const UNKNOWN: ExpenseCategoryDto = {
  id: 'unknown',
  name: '—',
  icon: null,
  sortOrder: 0,
};

/**
 * Pure: the Expenses segment from DTOs, a rate table and a display currency,
 * for one month. Undefined while an input is missing.
 *
 * The current month is the plan as it is today, by the one rule of every plan
 * figure (CONTEXT.md, Active period): it stands beside what is left and has to
 * add up to it. Any other month shows the obligations that were live in it, on
 * a day at least. What falls outside is not dropped — an expense that is over
 * and one that has not started are two different lists the screen can offer, so
 * paging never hides something the plan still holds.
 */
export function groupExpenses(
  dtos: readonly ExpenseDto[],
  categories: readonly ExpenseCategoryDto[],
  table: RateTable | undefined,
  registry: CurrencyRegistry,
  display: string,
  today: IsoDate,
  month: IsoDate = today,
  { budgets = [], hidden = false }: { budgets?: readonly Budget[]; hidden?: boolean } = {},
): ExpenseGroups | undefined {
  const currency = registry.get(display);
  if (!table || currency.isErr()) return undefined;
  const zero = Money.zero(currency.value);
  const all = dtos.map((d) => toExpense(d, registry));
  const now = firstOfMonth(month) === firstOfMonth(today);
  const from = now ? today : firstOfMonth(month);
  const to = now ? today : lastOfMonth(month);
  const current = all.filter((e) => isActiveWithin(e, from, to));
  const byCategory = new Map<string, ExpenseGroup>();
  let planned = zero;
  let essential = zero;
  const unconvertible: (Expense | Budget)[] = [];

  const costs = new Map<Expense | Budget, Money>();
  function count(group: ExpenseGroup, item: Expense | Budget, amount: Money) {
    const converted = table!.convert(amount, display);
    if (converted.isErr()) {
      unconvertible.push(item);
      return;
    }
    const cost = converted.value;
    costs.set(item, cost);
    group.priced = true;
    group.total = group.total.add(cost)._unsafeUnwrap();
    planned = planned.add(cost)._unsafeUnwrap();
    if ('isEssential' in item && item.isEssential) essential = essential.add(cost)._unsafeUnwrap();
  }
  function groupOf(category: ExpenseCategoryDto): ExpenseGroup {
    const existing = byCategory.get(category.id);
    if (existing) return existing;
    const group = { category, rows: [], limits: [], total: zero, priced: false };
    byCategory.set(category.id, group);
    return group;
  }
  for (const expense of current) {
    const group = groupOf(categories.find((c) => c.id === expense.categoryId) ?? UNKNOWN);
    const monthly = monthlyAmount(expense);
    group.rows.push({ expense, monthly });
    count(group, expense, monthly);
  }
  for (const budget of budgets) {
    if (!isActiveWithin(budget, from, to)) continue;
    const group = groupOf({ ...UNKNOWN, id: 'limits' });
    group.limits.push(budget);
    count(group, budget, budget.monthlyLimit);
  }
  const byCost = (a: Expense | Budget, b: Expense | Budget) => {
    const left = costs.get(a),
      right = costs.get(b);
    return (
      (!hidden &&
        (left && right
          ? right.amount.comparedTo(left.amount)
          : Number(!!right) - Number(!!left))) ||
      a.name.localeCompare(b.name)
    );
  };
  const groups = [...byCategory.values()];
  for (const group of groups) {
    group.rows.sort((a, b) => byCost(a.expense, b.expense));
    group.limits.sort(byCost);
  }
  groups.sort(
    (a, b) =>
      fixedRank(a.category) - fixedRank(b.category) ||
      (hidden
        ? a.category.sortOrder - b.category.sortOrder
        : b.total.amount.comparedTo(a.total.amount)) ||
      a.category.name.localeCompare(b.category.name),
  );
  return {
    groups,
    planned,
    essential,
    ended: all.filter((e) => e.activeTo !== null && e.activeTo < from),
    upcoming: all
      .filter((e) => e.activeFrom > to)
      .sort((a, b) => a.activeFrom.localeCompare(b.activeFrom) || a.name.localeCompare(b.name))
      .map((expense) => ({ expense, monthly: monthlyAmount(expense) })),
    unconvertible,
  };
}
