import { computed } from 'vue';
import { monthPlan, type MonthPlan } from '@magermoney/domain';
import { useBudgets } from '@/modules/budgets';
import { useCurrencyRegistry } from '@/modules/currencies';
import { useExpenses } from '@/modules/expenses';
import { useIncomeSources } from '@/modules/income';
import { rateNotes, todayIso, useDisplayCurrency, useRates, type RateGroup } from '@/modules/rates';
import { planCurrencies } from '@/shared/money/plan-currencies';

export interface PlanSummary {
  plan: MonthPlan;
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
  const today = todayIso();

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
      plan: monthPlan({ ...items, table, display: display.value, today }),
      notes: rateNotes(
        rates.rows.value,
        planCurrencies(items.sources, items.expenses, items.budgets, today),
        current.value,
      ),
    };
  });
}
