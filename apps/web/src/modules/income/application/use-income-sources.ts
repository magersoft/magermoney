import { computed, type ComputedRef, type MaybeRefOrGetter, toValue } from 'vue';
import { useQuery } from '@tanstack/vue-query';
import type { IncomeSourceDto } from '@magermoney/contracts';
import type { IncomeSource } from '@magermoney/domain';
import { useCurrencyRegistry } from '@/modules/currencies';
import { useApi } from '@/shared/api/use-api';
import { useNamedRecords } from '@/shared/query/use-named-records';
import { toIncomeSource } from '../domain/mappers';
import { incomeSourcesApi } from '../infrastructure/income-sources-api';

export const INCOME_SOURCES_KEY = ['income-sources'] as const;

/** The query behind `useIncomeSources`, for whoever has to know how the reading goes. */
function useIncomeSourcesQuery() {
  const api = incomeSourcesApi(useApi());
  return useQuery({ queryKey: INCOME_SOURCES_KEY, queryFn: api.list });
}

/** The sources something names by id: one an old list lacks is unknown, not gone (`useNamedRecords`). */
export const useNamedSources = (named: () => readonly string[]) =>
  useNamedRecords({ key: INCOME_SOURCES_KEY, query: useIncomeSourcesQuery() }, named);

/** Every source, ended ones included: one query, and the screens decide what "current" means with the domain's `isActiveOn`. */
export function useIncomeSources(): {
  sources: ComputedRef<IncomeSource[]>;
  dtos: ComputedRef<IncomeSourceDto[]>;
  isLoading: ComputedRef<boolean>;
  /** An answer is there, from the server or the saved cache. False while the request waits for the connection. */
  isLoaded: ComputedRef<boolean>;
  isError: ComputedRef<boolean>;
  /** The list is being asked for now; false while the request waits for the connection. */
  isFetching: ComputedRef<boolean>;
  refetch: () => void;
} {
  const registry = useCurrencyRegistry();
  const query = useIncomeSourcesQuery();
  const dtos = computed(() => query.data.value ?? []);
  return {
    dtos,
    sources: computed(() => dtos.value.map((d) => toIncomeSource(d, registry.value))),
    isLoading: computed(() => query.isLoading.value),
    isLoaded: computed(() => query.data.value !== undefined),
    isError: computed(() => query.isError.value),
    isFetching: computed(() => query.isFetching.value),
    refetch: () => void query.refetch(),
  };
}

export function useIncomeSource(
  id: MaybeRefOrGetter<string>,
): ComputedRef<IncomeSourceDto | undefined> {
  const { dtos } = useIncomeSources();
  return computed(() => dtos.value.find((s) => s.id === toValue(id)));
}
