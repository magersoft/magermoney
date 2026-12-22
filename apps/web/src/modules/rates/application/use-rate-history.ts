import { computed, toValue, type ComputedRef, type MaybeRefOrGetter } from 'vue';
import { useQuery } from '@tanstack/vue-query';
import { RATE_HISTORY_MAX_DAYS } from '@magermoney/contracts';
import { RateHistory, splitPeriod, type IsoDate } from '@magermoney/domain';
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
 *
 * The API answers at most `RATE_HISTORY_MAX_DAYS` at a time, and the months
 * since the first close outgrow that in about a year, so a longer period is
 * asked for in pieces and read as one. Each piece also brings the newest rate
 * before it, a row the piece before already had; picking a day's rate does
 * not mind the repeat. One failed piece fails the whole history: a history
 * with a hole would price the days in it with an older rate, silently.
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
    queryFn: async () => {
      const pieces = splitPeriod(toValue(from)!, toValue(to), RATE_HISTORY_MAX_DAYS);
      const answers = await Promise.all(pieces.map((p) => api.history(p.from, p.to)));
      return answers.flat();
    },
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
    // `refetch` runs even a disabled query; with no period there is nothing to ask.
    refetch: () => {
      if (toValue(from) !== null) void query.refetch();
    },
  };
}
