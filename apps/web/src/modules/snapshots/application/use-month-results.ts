import { computed, type ComputedRef } from 'vue';
import {
  RateHistory,
  personalInflows,
  closeWindow,
  monthResults,
  savingsSummary,
  type IsoDate,
  type MonthResult,
  type SavingsSummary,
  type Snapshot,
  type YearMonth,
} from '@magermoney/domain';
import { useAccounts } from '@/modules/accounts';
import { useCurrencyRegistry } from '@/modules/currencies';
import { useIncomeSources, useInflows } from '@/modules/income';
import { useDisplayCurrency, useRateHistory } from '@/modules/rates';
import { accountNames, unpricedNames, type Unpriced } from './unpriced';
import { readFrom } from './read-from';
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
  return readFrom(closeWindow(ordered[i - 1]!, current.month, current.takenOn).from);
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
   * results rather than results with the missing part counted as nothing.
   */
  isReady: ComputedRef<boolean>;
  /**
   * What a month left out for want of a rate, by name, so a total that misses
   * something says so. The names come from the accounts and the income sources;
   * a list still on its way names nothing, and never holds the results back.
   */
  unpriced: (result: MonthResult) => Unpriced;
  /** The accounts archived with money on them during the month, by name; their money went into the outflows. */
  left: (result: MonthResult) => string[];
  /** When the server gave the oldest of the answers they are made from. */
  savedAt: ComputedRef<number | null>;
  isLoading: ComputedRef<boolean>;
  isError: ComputedRef<boolean>;
  refetch: () => void;
} {
  const snapshots = useSnapshots();
  const { closable } = useClosableMonth(snapshots);
  const registry = useCurrencyRegistry();
  const { current } = useDisplayCurrency();
  const from = computed(() => firstWindowFrom(snapshots.snapshots.value));
  /*
   * To the last day of the last window, not to today: no month here holds a later one, and a
   * request that named today would find nothing on the device tomorrow without a connection.
   */
  const to = computed(
    () => snapshots.snapshots.value.findLast((s) => s.kind === 'closed')?.takenOn ?? null,
  );
  const sources = useIncomeSources();
  const inflows = useInflows(() => ({ from: from.value ?? undefined, to: to.value ?? undefined }), {
    enabled: () => from.value !== null,
  });
  const rateHistory = useRateHistory(from, () => to.value ?? from.value ?? '');
  const display = computed(() => registry.value.get(current.value).unwrapOr(null));

  /* Months from the sheet alone carry no Inflows and need no rates. */
  const isReady = computed(
    () =>
      snapshots.isLoaded.value &&
      display.value !== null &&
      (from.value === null ||
        (sources.isLoaded.value && inflows.isLoaded.value && rateHistory.history.value !== null)),
  );

  const accounts = useAccounts();

  const results = computed(() => {
    if (!isReady.value || !display.value) return [];
    return monthResults({
      snapshots: snapshots.snapshots.value,
      inflows: personalInflows(sources.sources.value, inflows.inflows.value),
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
    unpriced: (result) =>
      unpricedNames(result.unconvertible, {
        accounts: accounts.accounts.value,
        sources: sources.sources.value,
        inflows: inflows.inflows.value,
      }),
    left: (result) => accountNames(result.leftAccounts, accounts.accounts.value),
    savedAt: computed(() => {
      const months = snapshots.savedAt.value;
      if (from.value === null || months === null) return months;
      return Math.min(months, inflows.savedAt.value ?? months);
    }),
    isLoading: computed(
      () =>
        snapshots.isLoading.value ||
        (from.value !== null && sources.isLoading.value) ||
        inflows.isLoading.value ||
        rateHistory.isLoading.value,
    ),
    isError: computed(
      () =>
        snapshots.isError.value ||
        (from.value !== null && sources.isError.value) ||
        inflows.isError.value ||
        rateHistory.isError.value,
    ),
    refetch: () => {
      snapshots.refetch();
      // With no window there is no period: `refetch` would ask for every receipt ever made.
      if (from.value === null) return;
      sources.refetch();
      inflows.refetch();
      rateHistory.refetch();
    },
  };
}
