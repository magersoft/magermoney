import { computed, type ComputedRef } from 'vue';
import { toAccount, useAccounts } from '@/modules/accounts';
import { toRate, useCurrencyRegistry } from '@/modules/currencies';
import { todayIso, useDisplayCurrency, useRates } from '@/modules/rates';
import { sinceClose, type SinceClose } from './since-close';
import { useSnapshots } from './use-snapshots';

/**
 * `sinceClose` over the lists the app already holds. Null until all of them are
 * there: a list on its way is not an empty one, and would read as a loss.
 */
export function useSinceClose(source: ReturnType<typeof useSnapshots> = useSnapshots()): {
  since: ComputedRef<SinceClose | null>;
} {
  const today = todayIso();
  const accounts = useAccounts();
  const rates = useRates();
  const registry = useCurrencyRegistry();
  const { current } = useDisplayCurrency();
  return {
    since: computed(() => {
      const display = registry.value.get(current.value).unwrapOr(null);
      if (!display || !source.isLoaded.value || !accounts.isLoaded.value || !rates.table.value)
        return null;
      return sinceClose({
        snapshots: source.snapshots.value,
        accounts: accounts.accounts.value.map((a) => toAccount(a, registry.value)),
        rates: rates.rows.value.map(toRate),
        today,
        display,
        registry: registry.value,
      });
    }),
  };
}
