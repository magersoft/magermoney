import { computed, type ComputedRef, type MaybeRefOrGetter, toValue } from 'vue';
import { useQuery } from '@tanstack/vue-query';
import type { InflowDto } from '@magermoney/contracts';
import type { Inflow } from '@magermoney/domain';
import { useCurrencyRegistry } from '@/modules/currencies';
import { useApi } from '@/shared/api/use-api';
import { toInflow } from '../domain/mappers';
import { inflowsApi } from '../infrastructure/inflows-api';

export interface InflowParams {
  from?: string | undefined;
  to?: string | undefined;
  sourceId?: string | undefined;
}

/** Every inflow list, whatever window or source it is filtered by. */
export const INFLOWS_KEY = ['inflows'] as const;
/** Nulls rather than missing keys, so `{}` and `{ from: undefined }` are one cache entry. */
export const inflowsKey = (p: InflowParams) =>
  ['inflows', { from: p.from ?? null, to: p.to ?? null, sourceId: p.sourceId ?? null }] as const;

/** Whether a row belongs in the list these params describe — what an optimistic insert has to decide per cache entry. */
export function matchesInflowParams(
  row: { receivedOn: string; incomeSourceId: string },
  p: InflowParams,
): boolean {
  if (p.from && row.receivedOn < p.from) return false;
  if (p.to && row.receivedOn > p.to) return false;
  if (p.sourceId && row.incomeSourceId !== p.sourceId) return false;
  return true;
}

export function useInflows(
  params: MaybeRefOrGetter<InflowParams>,
  /** `enabled: false` asks nothing: a screen whose window is not known yet. */
  options: { enabled?: MaybeRefOrGetter<boolean> } = {},
): {
  inflows: ComputedRef<Inflow[]>;
  dtos: ComputedRef<InflowDto[]>;
  isLoading: ComputedRef<boolean>;
  /** An answer is there, from the server or the saved cache. False while the request waits for the connection. */
  isLoaded: ComputedRef<boolean>;
  isError: ComputedRef<boolean>;
  /** The list is being asked for now; false while the request waits for the connection. */
  isFetching: ComputedRef<boolean>;
  /** When the server gave this list, for a screen that shows it without a connection. */
  savedAt: ComputedRef<number | null>;
  refetch: () => void;
} {
  const api = inflowsApi(useApi());
  const registry = useCurrencyRegistry();
  const query = useQuery({
    queryKey: computed(() => inflowsKey(toValue(params))),
    queryFn: () => api.list(toValue(params)),
    enabled: computed(() => toValue(options.enabled ?? true)),
  });
  const dtos = computed(() => query.data.value ?? []);
  return {
    dtos,
    inflows: computed(() => dtos.value.map((d) => toInflow(d, registry.value))),
    isLoading: computed(() => query.isLoading.value),
    isLoaded: computed(() => query.data.value !== undefined),
    isError: computed(() => query.isError.value),
    isFetching: computed(() => query.isFetching.value),
    savedAt: computed(() => query.dataUpdatedAt.value || null),
    refetch: () => void query.refetch(),
  };
}
