import { computed, toValue, type MaybeRefOrGetter } from 'vue';
import { SNAPSHOTS_KEY } from '@/modules/snapshots';
import { useQueuedPurchases, withPurchases } from './queued-purchases';
import { NO_BUDGET, useSpendsUnder } from '@/modules/spends';
import { useReadRegion } from '@/shared/query/screen-state';
import { useBudgetPeriod } from './use-budget-tab';

/** Every Spend of one Budget, or of none, and the period some of them are of. */
export function useSpendList(budgetId: MaybeRefOrGetter<string>) {
  const { spends: saved, keys } = useSpendsUnder(budgetId);
  const queued = useQueuedPurchases();
  const pending = () => queued().filter((s) => (s.budgetId ?? NO_BUDGET) === toValue(budgetId));
  const spends = computed(() => saved.value && withPurchases(saved.value, pending()));
  const { period } = useBudgetPeriod();
  const region = useReadRegion({
    keys: () => [SNAPSHOTS_KEY, ...keys()],
    ready: () => spends.value !== undefined && period.value !== undefined,
  });
  return { ...region, spends, period, pending: computed(pending) };
}
