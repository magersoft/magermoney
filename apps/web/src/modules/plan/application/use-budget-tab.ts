import { computed, ref, watch, type ComputedRef } from 'vue';
import { useQueryClient } from '@tanstack/vue-query';
import { addDays, budgetPeriod, firstOfMonth, type BudgetPeriod } from '@magermoney/domain';
import { useAccounts } from '@/modules/accounts';
import { useBudgets } from '@/modules/budgets';
import { useCurrencyRegistry } from '@/modules/currencies';
import { useDisplayCurrency, useRates } from '@/modules/rates';
import { SNAPSHOTS_KEY, useSnapshots } from '@/modules/snapshots';
import { NO_BUDGET, spendsFrom, useSpends, useSpendsUnder } from '@/modules/spends';
import { isLateAt } from '@/shared/api/connection';
import { useToday } from '@/shared/dates/today';
import { useOldNumbers } from '@/shared/query/old-numbers';
import { useReadRegion } from '@/shared/query/screen-state';
import { useQueuedPurchases, withPurchases } from './queued-purchases';
import { buildBudgetTab, type BudgetTab } from './budget-tab';

/** The period the limits are for, by the closes; the calendar month where none is known. */
export function useBudgetPeriod() {
  const client = useQueryClient();
  const closes = useSnapshots();
  const today = useToday();
  return {
    today,
    /** Undefined while the closes are not here: without them nobody knows what a limit is for. */
    period: computed<BudgetPeriod | undefined>(() =>
      closes.isLoaded.value ? budgetPeriod(closes.snapshots.value, today.value) : undefined,
    ),
    snapshots: closes.snapshots,
    isLoading: computed(() => closes.isLoading.value && !isLateAt(client, SNAPSHOTS_KEY)),
  };
}

/** What the Budgets tab is made of. */
export function useBudgetTab(): {
  /** Undefined while the budgets, the rates or the display currency are missing. */
  tab: ComputedRef<BudgetTab | undefined>;
  /** The Spends or the closes are on their way, and there is nothing older to show. */
  isLoading: ComputedRef<boolean>;
  /**
   * What is not coming. Without the Spends of the period or the closes only the limits are
   * told; without the older ones nobody knows whether there is one under no Budget.
   */
  missing: ComputedRef<'spends' | 'older' | null>;
  /**
   * Whether there is a Spend without a Budget, of any day. «Unknown» is a list that did not
   * come: the way to them stays, and nothing is said of how much it is.
   */
  loose: ComputedRef<boolean | 'unknown'>;
  retry: () => Promise<void>;
  retrying: ComputedRef<boolean>;
  /** What is shown is older than the last try to read it. */
  refreshFailed: ComputedRef<boolean>;
} {
  const accounts = useAccounts();
  const budgets = useBudgets();
  const rates = useRates();
  const registry = useCurrencyRegistry();
  const { current } = useDisplayCurrency();
  const { period, today, snapshots, isLoading: closesLoading } = useBudgetPeriod();
  /* As on Home, so that both read one list; a period that has run longer needs an older one. */
  const from = computed(() => {
    const usual = firstOfMonth(addDays(firstOfMonth(today.value), -1));
    const begun = period.value && firstOfMonth(period.value.from);
    return begun && begun < usual ? begun : usual;
  });
  const recorded = useSpends(() => spendsFrom(from.value));
  const pending = useQueuedPurchases();
  const purchases = computed(
    () => recorded.spends.value && withPurchases(recorded.spends.value, pending()),
  );
  /*
   * One list for every sum here. The one of all times is asked for only to learn whether
   * there is an older Spend without a Budget, and nothing is ever counted by it.
   */
  const inList = computed(() => !!(purchases.value ?? pending()).some((s) => s.budgetId === null));
  const history = useSpendsUnder(NO_BUDGET, () => !recorded.isLoading.value && !inList.value);

  /** For the sums, which do not need the history. */
  const waiting = computed(() => closesLoading.value || recorded.isLoading.value);
  /*
   * The first wait is over. From then on the screen keeps what it says, whatever is asked
   * again: a part of it that asks as it appears would take itself away, and so without end.
   */
  const told = ref(false);
  watch(waiting, (now) => (told.value ||= !now), { immediate: true });
  const missing = computed(
    () => !accounts.isLoaded.value || !period.value || !recorded.spends.value,
  );
  const loose = computed(() => {
    if (inList.value) return true;
    const older = history.spends.value;
    if (older) return older.length > 0;
    // The period already has its sums. Only the link needs the older history.
    return told.value && !history.isLoading.value && 'unknown';
  });
  const known = computed<BudgetTab | undefined>((shown) => {
    if (!budgets.isLoaded.value) return undefined;
    /* The numbers of before stand until the new ones are whole. */
    if (waiting.value && shown?.known) return shown;
    return buildBudgetTab({
      budgets: budgets.dtos.value,
      spends: waiting.value || missing.value ? null : purchases.value,
      snapshots: period.value ? snapshots.value : null,
      table: rates.table.value,
      registry: registry.value,
      display: current.value,
      today: today.value,
    });
  });
  useOldNumbers(() => !!known.value?.known && waiting.value);
  const region = useReadRegion({
    keys: () => [SNAPSHOTS_KEY, ...recorded.keys(), ...history.keys()],
    ready: () => !missing.value && loose.value !== 'unknown',
  });
  return {
    tab: known,
    isLoading: computed(() => !told.value),
    missing: computed(() => {
      if (!told.value || !budgets.isLoaded.value) return null;
      if (!(known.value?.known ?? !missing.value)) return 'spends';
      const asking = history.isLoading.value && !region.retrying.value;
      return loose.value === 'unknown' && !asking ? 'older' : null;
    }),
    loose,
    retry: region.retry,
    retrying: region.retrying,
    refreshFailed: region.refreshFailed,
  };
}
