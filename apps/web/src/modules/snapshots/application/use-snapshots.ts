import { computed, type ComputedRef } from 'vue';
import { useQuery } from '@tanstack/vue-query';
import type { SnapshotDto } from '@magermoney/contracts';
import {
  closableMonth,
  compareMonths,
  firstDayOf,
  upcomingClose,
  type NextClose,
  type Snapshot,
  type YearMonth,
} from '@magermoney/domain';
import { useCurrencyRegistry } from '@/modules/currencies';
import { useApi } from '@/shared/api/use-api';
import { toSnapshot } from '../domain/mappers';
import { snapshotsApi } from '../infrastructure/snapshots-api';
import { formatMonthNameStart, formatNearDay, type DateLocale } from '@/shared/dates/format';
import { useToday } from '@/shared/dates/today';

export const SNAPSHOTS_KEY = ['snapshots'] as const;

export interface SnapshotsQuery {
  /** Every closed or imported month, oldest first. */
  snapshots: ComputedRef<Snapshot[]>;
  dtos: ComputedRef<SnapshotDto[]>;
  /** The list has arrived (from the server or the device), so an empty one means no months. */
  isLoaded: ComputedRef<boolean>;
  isLoading: ComputedRef<boolean>;
  isError: ComputedRef<boolean>;
  /** When the server gave this list, for a screen that shows it without a connection. */
  savedAt: ComputedRef<number | null>;
  refetch: () => void;
}

/** One person has a few dozen months, so the list carries everything and the rest is derived (ADR 0003). */
export function useSnapshots(): SnapshotsQuery {
  const api = snapshotsApi(useApi());
  const registry = useCurrencyRegistry();
  const query = useQuery({ queryKey: SNAPSHOTS_KEY, queryFn: api.list });
  const dtos = computed(() => query.data.value ?? []);
  return {
    dtos,
    snapshots: computed(() =>
      dtos.value
        .map((d) => toSnapshot(d, registry.value))
        .sort((a, b) => compareMonths(a.month, b.month)),
    ),
    isLoaded: computed(() => query.data.value !== undefined),
    isLoading: computed(() => query.isLoading.value),
    isError: computed(() => query.isError.value),
    savedAt: computed(() => query.dataUpdatedAt.value || null),
    refetch: () => void query.refetch(),
  };
}

/** «Декабрь» and «1 января», for the one phrase that says when a month can be closed. */
export const upcomingWords = (next: NextClose, locale: DateLocale) => ({
  month: formatMonthNameStart(firstDayOf(next.month), locale),
  date: formatNearDay(next.from, locale),
});

/**
 * The month that can be closed today, by the rule the API applies. Null until
 * the list has arrived: with no months yet the rule offers last month, and
 * that guess would flash on screen for someone who closed it long ago.
 */
export function useClosableMonth(source: SnapshotsQuery = useSnapshots()): {
  closable: ComputedRef<YearMonth | null>;
  /** The month whose turn comes and the day it does, while nothing can be closed. */
  upcoming: ComputedRef<NextClose | null>;
} {
  const today = useToday();
  return {
    closable: computed(() =>
      source.isLoaded.value ? closableMonth(source.snapshots.value, today.value) : null,
    ),
    upcoming: computed(() =>
      source.isLoaded.value ? upcomingClose(source.snapshots.value, today.value) : null,
    ),
  };
}
