import type { ExpenseCategoryDto, ExpenseDto } from '@magermoney/contracts';
import {
  Money,
  firstOfMonth,
  isActiveWithin,
  lastOfMonth,
  monthlyAmount,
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
  unconvertible: Expense[];
}

const UNKNOWN: ExpenseCategoryDto = {
  id: '',
  name: '—',
  icon: null,
  sortOrder: Number.MAX_SAFE_INTEGER,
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
  const unconvertible: Expense[] = [];

  for (const expense of [...current].sort((a, b) => a.name.localeCompare(b.name))) {
    const category = categories.find((c) => c.id === expense.categoryId) ?? UNKNOWN;
    const group = byCategory.get(category.id) ?? { category, rows: [], total: zero, priced: false };
    const monthly = monthlyAmount(expense);
    group.rows.push({ expense, monthly });
    const converted = table.convert(monthly, display);
    if (converted.isErr()) unconvertible.push(expense);
    else {
      group.priced = true;
      group.total = group.total.add(converted.value)._unsafeUnwrap();
      planned = planned.add(converted.value)._unsafeUnwrap();
      if (expense.isEssential) essential = essential.add(converted.value)._unsafeUnwrap();
    }
    byCategory.set(category.id, group);
  }

  return {
    groups: [...byCategory.values()].sort(
      (a, b) =>
        a.category.sortOrder - b.category.sortOrder ||
        a.category.name.localeCompare(b.category.name),
    ),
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
