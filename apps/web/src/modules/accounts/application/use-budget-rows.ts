import { computed } from 'vue';
import { amountsHidden } from '@magermoney/ui';
import { budgetPeriod, budgetSpending, Money } from '@magermoney/domain';
import { toBudget } from '@/modules/budgets';
import { useCurrencyRegistry } from '@/modules/currencies';
import { useRates } from '@/modules/rates';
import { useSnapshots } from '@/modules/snapshots';
import { useSpends } from '@/modules/spends';
import { todayIso } from '@/shared/dates/today';
import type { Distribution } from './distribution';

/** The limit belongs to the current plan period. The split is always in the account currency. */
export function useBudgetRows(question: Distribution) {
  const { budgets, day, account } = question;
  const registry = useCurrencyRegistry();
  const snapshots = useSnapshots();
  const period = computed(() => budgetPeriod(snapshots.snapshots.value, todayIso()));
  const { spends } = useSpends(() => ({
    from: period.value.close?.takenOn ?? period.value.from,
    knownAfter: period.value.close?.takenAt ?? period.value.from + 'T00:00:00.000Z',
  }));
  const rates = useRates(
    day,
    budgets.some((b) => b.currency !== account.currency),
  );
  return computed(() =>
    budgets.map((b) => {
      const codes = b.currency === account.currency ? [] : [account.currency, b.currency];
      const missing = codes.find((c) => !rates.table.value?.rateOf(c).isOk());
      const budget = toBudget(b, registry.value);
      const amounts =
        amountsHidden() || !snapshots.isLoaded.value
          ? null
          : spends.value
              ?.filter((s) => s.budgetId === b.id)
              .map((s) => ({
                ...s,
                budgetAmount: Money.of(s.budgetAmount!, budget.monthlyLimit.currency),
              }));
      return {
        ...b,
        missing,
        loading: !!missing && rates.isLoading.value,
        left: amounts
          ? budgetSpending(budget, amounts, period.value)
              .map((r) => r.left)
              .unwrapOr(null)
          : null,
      };
    }),
  );
}
