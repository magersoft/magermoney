import { computed, toValue, type ComputedRef, type MaybeRefOrGetter } from 'vue';
import { useQuery } from '@tanstack/vue-query';
import { RateHistory, type IsoDate } from '@magermoney/domain';
import { toRate, useCurrencyRegistry } from '@/modules/currencies';
import { useApi } from '@/shared/api/use-api';
import { ratesApi } from '../infrastructure/rates-api';

/** Under `RATES_KEY`, so a refresh or a manual rate reaches the history too. */
export const rateHistoryKey = (from: IsoDate | null, to: IsoDate) =>
  ['rates', 'history', from, to] as const;

/**
 * The rates of a period, as the domain's `RateHistory`: each day answered
 * with the rates in force that day, by the same rule `/rates` uses. Asks
 * nothing while `from` is null. `history` stays null until the rows and the
 * currency registry are both there.
 */
export function useRateHistory(
  from: MaybeRefOrGetter<IsoDate | null>,
  to: MaybeRefOrGetter<IsoDate>,
): {
  history: ComputedRef<RateHistory | null>;
  /** The first answer is on its way. False once it failed, or while it waits for the connection. */
  isLoading: ComputedRef<boolean>;
  isError: ComputedRef<boolean>;
  refetch: () => void;
} {
  const api = ratesApi(useApi());
  const registry = useCurrencyRegistry();
  const query = useQuery({
    queryKey: computed(() => rateHistoryKey(toValue(from), toValue(to))),
    queryFn: () => api.history(toValue(from)!, toValue(to)),
    enabled: computed(() => toValue(from) !== null),
  });

  const history = computed(() => {
    const rows = query.data.value;
    if (!rows || registry.value.all().length === 0) return null;
    return new RateHistory(rows.map(toRate), registry.value);
  });

  return {
    history,
    isLoading: computed(() => query.isLoading.value),
    isError: computed(() => query.isError.value),
    refetch: () => void query.refetch(),
  };
}
