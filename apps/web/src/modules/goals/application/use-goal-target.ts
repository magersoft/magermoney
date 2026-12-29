import { useI18n } from 'vue-i18n';
import { amountsHidden } from '@magermoney/ui';
import { liveTarget, type Currency, type GoalRule } from '@magermoney/domain';
import { useBudgets } from '@/modules/budgets';
import { useExpenses } from '@/modules/expenses';
import { useIncomeSources } from '@/modules/income';
import { useRates } from '@/modules/rates';
import { useToday } from '@/shared/dates/today';

export function useGoalTarget() {
  const { t } = useI18n();
  const income = useIncomeSources();
  const expenses = useExpenses();
  const budgets = useBudgets();
  const rates = useRates();
  const today = useToday();
  function resolve(rule: GoalRule, display: Currency) {
    if (amountsHidden()) return { issue: 'hidden' } as const;
    const table = rates.table.value;
    const reads = rule.kind === 'expenses' ? [expenses, budgets] : [income];
    if (!table || reads.some((r) => !r.isLoaded.value || r.isError.value))
      return { issue: 'pending' } as const;
    const sources = income.sources.value;
    const target = liveTarget(rule, {
      display,
      today: today.value,
      table,
      sources,
      budgets: budgets.budgets.value,
      expenses: expenses.expenses.value,
    });
    if (typeof target === 'string') return { issue: target };
    const basis =
      rule.kind === 'expenses'
        ? t('goals.byPlan', { n: rule.months })
        : t('goals.bySource', {
            percent: rule.percent,
            name: sources.find((s) => s.id === rule.sourceId)!.name,
          });
    return { target, basis };
  }
  return { resolve, sources: income.sources };
}
