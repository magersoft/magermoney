import type { MaybeRefOrGetter } from 'vue';
import { SNAPSHOTS_KEY } from '@/modules/snapshots';
import { useSpendsUnder } from '@/modules/spends';
import { useReadRegion } from '@/shared/query/screen-state';
import { useBudgetPeriod } from './use-budget-tab';

/** Every Spend of one Budget, or of none, and the period some of them are of. */
export function useSpendList(budgetId: MaybeRefOrGetter<string>) {
  const { spends, keys } = useSpendsUnder(budgetId);
  const { period } = useBudgetPeriod();
  const region = useReadRegion({
    keys: () => [SNAPSHOTS_KEY, ...keys()],
    ready: () => spends.value !== undefined && period.value !== undefined,
  });
  return { ...region, spends, period };
}
