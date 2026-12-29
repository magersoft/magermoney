import {
  isActiveOn,
  type Budget,
  type Expense,
  type IncomeSource,
  type IsoDate,
} from '@magermoney/domain';

/** The same active items that contribute to monthPlan, even without a billing day. */
export function planCurrencies(
  sources: readonly IncomeSource[],
  expenses: readonly Expense[],
  budgets: readonly Budget[],
  today: IsoDate,
): string[] {
  return [
    ...sources
      .filter((s) => !s.separate && isActiveOn(s, today))
      .map((s) => s.grossAmount.currency.code),
    ...expenses.filter((e) => isActiveOn(e, today)).map((e) => e.amount.currency.code),
    ...budgets.filter((b) => isActiveOn(b, today)).map((b) => b.monthlyLimit.currency.code),
  ];
}
