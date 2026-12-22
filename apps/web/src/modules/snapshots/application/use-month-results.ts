import { computed, type ComputedRef } from 'vue';
import {
  RateHistory,
  closeWindow,
  monthResults,
  savingsSummary,
  type IsoDate,
  type MonthResult,
  type SavingsSummary,
  type Snapshot,
  type YearMonth,
} from '@magermoney/domain';
import { useCurrencyRegistry } from '@/modules/currencies';
import { useInflows } from '@/modules/income';
import { todayIso, useDisplayCurrency, useRateHistory } from '@/modules/rates';
import { useClosableMonth, useSnapshots } from './use-snapshots';

/**
 * Where the earliest closed month's Inflows start: the first window that has a
 * month before it. Null while every month is from the sheet, whose months
 * carry no Inflows and need no rates.
 */
function firstWindowFrom(ordered: readonly Snapshot[]): IsoDate | null {
  const i = ordered.findIndex((s, at) => at > 0 && s.kind === 'closed');
  const current = ordered[i];
  if (!current || current.kind !== 'closed') return null;
  return closeWindow(ordered[i - 1]!, current.month, current.takenOn).from;
}

/**
 * Every month's result and the year's summary, in the display currency
 * (Savings analytics, CONTEXT.md). Derived on the device from the Snapshots,
 * the Inflows of every closed window and the rates of their days (ADR 0003).
 */
export function useMonthResults(): {
  results: ComputedRef<MonthResult[]>;
  summary: ComputedRef<SavingsSummary | null>;
  closable: ComputedRef<YearMonth | null>;
  /**
   * Every answer the results are made from is there. Until then there are no
   * results rather than results with the missing part counted as nothing:
   * offline on a new day the months come back from the saved cache, but the
   * receipts and rates up to today do not.
   */
  isReady: ComputedRef<boolean>;
  isLoading: ComputedRef<boolean>;
  isError: ComputedRef<boolean>;
  refetch: () => void;
} {
  const today = todayIso();
  const snapshots = useSnapshots();
  const { closable } = useClosableMonth(snapshots);
  const registry = useCurrencyRegistry();
  const { current } = useDisplayCurrency();
  const from = computed(() => firstWindowFrom(snapshots.snapshots.value));
  const inflows = useInflows(() => ({ from: from.value ?? undefined, to: today }), {
    enabled: () => from.value !== null,
  });
  const rateHistory = useRateHistory(from, today);
  const display = computed(() => registry.value.get(current.value).unwrapOr(null));

  /* Months from the sheet alone carry no Inflows and need no rates. */
  const isReady = computed(
    () =>
      snapshots.isLoaded.value &&
      display.value !== null &&
      (from.value === null || (inflows.isLoaded.value && rateHistory.history.value !== null)),
  );

  const results = computed(() => {
    if (!isReady.value || !display.value) return [];
    return monthResults({
      snapshots: snapshots.snapshots.value,
      inflows: inflows.inflows.value,
      // Only months from the sheet are left without a history, and they read no rates.
      history: rateHistory.history.value ?? new RateHistory([], registry.value),
      display: display.value,
      registry: registry.value,
    });
  });

  return {
    results,
    summary: computed(() =>
      isReady.value && display.value ? savingsSummary(results.value, display.value) : null,
    ),
    closable,
    isReady,
    isLoading: computed(
      () => snapshots.isLoading.value || inflows.isLoading.value || rateHistory.isLoading.value,
    ),
    isError: computed(
      () => snapshots.isError.value || inflows.isError.value || rateHistory.isError.value,
    ),
    refetch: () => {
      snapshots.refetch();
      // With no window there is no period: `refetch` would ask for every receipt ever made.
      if (from.value === null) return;
      inflows.refetch();
      rateHistory.refetch();
    },
  };
}
