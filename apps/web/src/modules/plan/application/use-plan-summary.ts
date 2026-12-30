import { computed } from 'vue';
import { monthPlan, type MonthPlan } from '@magermoney/domain';
import { useBudgets } from '@/modules/budgets';
import { useCurrencyRegistry } from '@/modules/currencies';
import { useExpenses } from '@/modules/expenses';
import { useIncomeSources } from '@/modules/income';
import { rateNotes, useDisplayCurrency, useRates, type RateGroup } from '@/modules/rates';
import { useSnapshots } from '@/modules/snapshots';
import { planCurrencies } from '@/shared/money/plan-currencies';
import { useToday } from '@/shared/dates/today';

export interface PlanSummary {
  plan: MonthPlan;
  hasBudgets: boolean;
  notes: RateGroup[];
}

/** One set of quotes for the open ledger and the remainder below it. */
export function usePlanSummary() {
  const sources = useIncomeSources();
  const expenses = useExpenses();
  const budgets = useBudgets();
  const rates = useRates();
  const registry = useCurrencyRegistry();
  const { current } = useDisplayCurrency();
  const today = useToday();
  /* What is left says how long ago a month was closed: asked for with the rest, not after it. */
  useSnapshots();

  return computed<PlanSummary | undefined>(() => {
    const table = rates.table.value;
    const display = registry.value.get(current.value);
    if (!table || display.isErr()) return undefined;
    if (!sources.isLoaded.value || !expenses.isLoaded.value || !budgets.isLoaded.value)
      return undefined;
    const items = {
      sources: sources.sources.value,
      expenses: expenses.expenses.value,
      budgets: budgets.budgets.value,
    };
    return {
      hasBudgets: items.budgets.length > 0,
      plan: monthPlan({ ...items, table, display: display.value, today: today.value }),
      notes: rateNotes(
        rates.rows.value,
        planCurrencies(items.sources, items.expenses, items.budgets, today.value),
        current.value,
      ),
    };
  });
}
