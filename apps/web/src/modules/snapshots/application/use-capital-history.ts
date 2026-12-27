import { computed, type ComputedRef } from 'vue';
import { toAccount, useAccounts } from '@/modules/accounts';
import { toRate, useCurrencyRegistry } from '@/modules/currencies';
import { todayIso, useDisplayCurrency, useRates } from '@/modules/rates';
import { capitalHistory, type CapitalMonth } from './capital-history';
import { useSnapshots } from './use-snapshots';

/**
 * `capitalHistory` over the lists the app already holds. Null until all of
 * them are there: a list on its way is not an empty one, and would read as a loss.
 */
export function useCapitalHistory(source: ReturnType<typeof useSnapshots> = useSnapshots()): {
  history: ComputedRef<CapitalMonth[] | null>;
} {
  const today = todayIso();
  const accounts = useAccounts();
  const rates = useRates();
  const registry = useCurrencyRegistry();
  const { current } = useDisplayCurrency();
  return {
    history: computed(() => {
      const display = registry.value.get(current.value).unwrapOr(null);
      if (!display || !source.isLoaded.value || !accounts.isLoaded.value || !rates.table.value)
        return null;
      return capitalHistory({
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
