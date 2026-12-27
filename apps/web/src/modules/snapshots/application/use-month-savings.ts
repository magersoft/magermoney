import { computed, type ComputedRef } from 'vue';
import type { Money, YearMonth } from '@magermoney/domain';
import { useSavingsHistory } from './use-savings-history';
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

/** Every month's Saved, oldest first, for a screen that shows that and nothing else (the Home tile). */
export function useMonthSavings(source: ReturnType<typeof useSnapshots> = useSnapshots()): {
  months: ComputedRef<MonthSaving[]>;
} {
  const { months } = useSavingsHistory(source);
  return {
    months: computed(() =>
      months.value.map((m) => ({
        month: m.month,
        saved: m.saved,
        withRates: m.includesRevaluation,
        incomplete: m.unpriced.length > 0,
      })),
    ),
  };
}
