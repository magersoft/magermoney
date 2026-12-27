import { computed, type ComputedRef } from 'vue';
import { RateHistory, monthResults, type Money, type YearMonth } from '@magermoney/domain';
import { useCurrencyRegistry } from '@/modules/currencies';
import { useDisplayCurrency } from '@/modules/rates';
import { useSnapshots } from './use-snapshots';

/** What one month put aside, in the display currency; null where the month has none to show. */
export interface MonthSaving {
  month: YearMonth;
  saved: Money | null;
  /** The rate moves are inside it, so it is a change and not what was put aside. */
  withRates: boolean;
  /** Saved leaves out accounts that had no frozen rate to the display currency. */
  incomplete: boolean;
}

/**
 * Every month's Saved, oldest first, from the Snapshots alone — for a screen
 * that shows what was put aside and nothing else (the Home tile).
 *
 * Saved is the balance changes at the closing rates the Snapshots froze, so it
 * needs neither the receipts of the windows nor the rates of their days; those
 * only make up Received and Spent. Leaving them out keeps the cost of a glance
 * at Home to one list, however many months are closed. `useMonthResults` is
 * the whole month, for the screens that show it.
 */
export function useMonthSavings(source: ReturnType<typeof useSnapshots> = useSnapshots()): {
  months: ComputedRef<MonthSaving[]>;
} {
  const registry = useCurrencyRegistry();
  const { current } = useDisplayCurrency();
  const months = computed(() => {
    const display = registry.value.get(current.value).unwrapOr(null);
    if (!display || !source.isLoaded.value) return [];
    return monthResults({
      snapshots: source.snapshots.value,
      inflows: [],
      history: new RateHistory([], registry.value),
      display,
      registry: registry.value,
    }).map((r) => ({
      month: r.month,
      saved: r.saved,
      withRates: r.includesRevaluation,
      incomplete: r.unconvertible.accounts.length > 0,
    }));
  });
  return { months };
}
