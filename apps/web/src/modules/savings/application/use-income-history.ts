import { computed } from 'vue';
import { useQueryClient } from '@tanstack/vue-query';
import { incomeHistory } from '@magermoney/domain';
import { amountsHidden } from '@magermoney/ui';
import {
  useInflows,
  useIncomeSources,
  useNamedSources,
  useLegacyIncome,
  inflowsKey,
  INCOME_SOURCES_KEY,
  LEGACY_INCOME_KEY,
} from '@/modules/income';
import { CURRENCIES_KEY, useCurrencyRegistry } from '@/modules/currencies';
import { PROFILE_KEY } from '@/modules/profile';
import {
  useDisplayCurrency,
  useRateHistory,
  rateHistoryKey,
  savedRateHistory,
} from '@/modules/rates';
import { receivedAt, connectionOf } from '@/shared/api/connection';
import { useToday } from '@/shared/dates/today';
import { useReadRegion } from '@/shared/query/screen-state';

export function useIncomeHistory() {
  const today = useToday();
  const { current, options, set } = useDisplayCurrency();
  const registry = useCurrencyRegistry();
  const { dtos: sources } = useIncomeSources();
  const { inflows, dtos } = useInflows({});
  const { data: legacy } = useLegacyIncome();
  const ids = computed(() => [...new Set(dtos.value.map((f) => f.incomeSourceId))]);
  const names = useNamedSources(() => ids.value);
  const days = computed(() => dtos.value.map((f) => f.receivedOn).sort());
  const from = computed(() => days.value[0] ?? null);
  const to = computed(() => days.value.at(-1) ?? '');
  const { history } = useRateHistory(from, to);
  const client = useQueryClient();
  const connection = connectionOf(client);
  const rateKeys = () => (from.value ? [rateHistoryKey(from.value, to.value)] : []);
  const rates = useReadRegion({ keys: rateKeys });
  const useSaved = computed(
    () => !history.value && (connection.value === 'offline' || rates.state.value === 'offline'),
  );
  const keys = () => [
    LEGACY_INCOME_KEY,
    inflowsKey({}),
    INCOME_SOURCES_KEY,
    CURRENCIES_KEY,
    PROFILE_KEY,
    ...(useSaved.value ? [] : rateKeys()),
  ];
  const read = useReadRegion({ keys });
  const savedAt = computed(() => {
    if (!read.refreshFailed.value) return null;
    const times = keys().map((queryKey) => {
      const query = client.getQueryCache().find({ queryKey, exact: true });
      return query ? receivedAt(client, query) : null;
    });
    return times.every((v) => v !== null) ? Math.min(...times) : null;
  });
  const display = computed(() => registry.value.get(current.value).unwrapOr(null));
  const state = computed(() => {
    if (read.state.value !== 'ready') return read.state.value;
    if (names.unknown.value) return names.problem.value ?? 'loading';
    if (ids.value.some(names.gone)) return 'missing';
    return display.value ? 'ready' : 'failed';
  });
  const book = computed(() => {
    if (
      state.value !== 'ready' ||
      !display.value ||
      !legacy.value ||
      (from.value && !history.value && !useSaved.value)
    )
      return null;
    const complete = history.value;
    return incomeHistory({
      today: today.value,
      display: display.value,
      legacy: legacy.value,
      hidden: amountsHidden(),
      sources: sources.value.map(({ id, name, separate }) => ({
        id,
        name,
        separate: separate ?? false,
      })),
      inflows: inflows.value,
      historyOn: complete ? () => complete : savedRateHistory(client, registry.value),
    });
  });
  return { ...read, state, book, savedAt, today, current, options, set };
}
