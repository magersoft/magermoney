import { computed, type ComputedRef } from 'vue';
import { RateHistory, monthResults, type MonthResult } from '@magermoney/domain';
import { useAccounts } from '@/modules/accounts';
import { useCurrencyRegistry } from '@/modules/currencies';
import { useDisplayCurrency } from '@/modules/rates';
import { accountNames } from './unpriced';
import { useSnapshots } from './use-snapshots';

/** A month as the Snapshots alone tell it: what was put aside, and what there was in the end. */
export interface SavedMonth extends Pick<
  MonthResult,
  'month' | 'kind' | 'capital' | 'saved' | 'revaluation' | 'includesRevaluation' | 'comment'
> {
  /** The Accounts `saved` leaves out: they had no frozen rate to the display currency. */
  unpriced: readonly string[];
}

/**
 * Every month's Saved and capital, oldest first, from the Snapshots alone.
 *
 * Saved is the balance changes at the closing rates the Snapshots froze, so it
 * needs neither the receipts of the windows nor the rates of their days; those
 * only make up Received and Spent, which are not here so nobody shows them as
 * nothing. One list is all it asks for, however many months are closed: Итоги
 * opens wherever that list was opened before, without a connection too.
 * `useMonthResults` is the whole month, for the screens that show it.
 */
export function useSavingsHistory(source: ReturnType<typeof useSnapshots> = useSnapshots()): {
  months: ComputedRef<SavedMonth[]>;
  isReady: ComputedRef<boolean>;
  /** When the server last answered with these months. */
  savedAt: ComputedRef<number | null>;
  /** The names of `unpriced`. A list still on its way names nothing, and never holds the months back. */
  namesOf: (accounts: readonly string[]) => string[];
} {
  const accounts = useAccounts();
  const registry = useCurrencyRegistry();
  const { current } = useDisplayCurrency();
  const display = computed(() => registry.value.get(current.value).unwrapOr(null));
  const isReady = computed(() => source.isLoaded.value && display.value !== null);
  const months = computed(() => {
    if (!isReady.value || !display.value) return [];
    return monthResults({
      snapshots: source.snapshots.value,
      inflows: [],
      history: new RateHistory([], registry.value),
      display: display.value,
      registry: registry.value,
    }).map((m): SavedMonth => ({
      month: m.month,
      kind: m.kind,
      capital: m.capital,
      saved: m.saved,
      revaluation: m.revaluation,
      includesRevaluation: m.includesRevaluation,
      comment: m.comment,
      unpriced: m.unconvertible.accounts,
    }));
  });
  return {
    months,
    isReady,
    savedAt: source.savedAt,
    namesOf: (ids) => accountNames(ids, accounts.accounts.value),
  };
}
