import { computed, ref, watch, type ComputedRef } from 'vue';
import { useQueryClient } from '@tanstack/vue-query';
import { addDays, budgetPeriod, firstOfMonth, type BudgetPeriod } from '@magermoney/domain';
import { useBudgets } from '@/modules/budgets';
import { useCurrencyRegistry } from '@/modules/currencies';
import { useDisplayCurrency, useRates } from '@/modules/rates';
import { SNAPSHOTS_KEY, useSnapshots } from '@/modules/snapshots';
import { NO_BUDGET, spendsFrom, useSpends, useSpendsUnder } from '@/modules/spends';
import { isLateAt } from '@/shared/api/connection';
import { useToday } from '@/shared/dates/today';
import { useOldNumbers } from '@/shared/query/old-numbers';
import { useReadRegion } from '@/shared/query/screen-state';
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
  /** They are not coming: only the limits are told. */
  isMissing: ComputedRef<boolean>;
  retry: () => Promise<void>;
  retrying: ComputedRef<boolean>;
} {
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
  const loose = useSpendsUnder(NO_BUDGET);

  const waiting = computed(
    () => closesLoading.value || recorded.isLoading.value || loose.isLoading.value,
  );
  /*
   * The first wait is over. From then on the screen keeps what it says, whatever is asked
   * again: a part of it that asks as it appears would take itself away, and so without end.
   */
  const told = ref(false);
  watch(waiting, (now) => (told.value ||= !now), { immediate: true });
  const missing = computed(
    () =>
      !waiting.value &&
      (!period.value || !recorded.spends.value || loose.spends.value === undefined),
  );
  const known = computed<BudgetTab | undefined>((shown) => {
    if (!budgets.isLoaded.value) return undefined;
    /* The numbers of before stand until the new ones are whole. */
    if (waiting.value && shown?.known) return shown;
    return buildBudgetTab({
      budgets: budgets.dtos.value,
      spends: waiting.value || missing.value ? null : recorded.spends.value,
      loose: loose.spends.value ?? null,
      snapshots: period.value ? snapshots.value : [],
      table: rates.table.value,
      registry: registry.value,
      display: current.value,
      today: today.value,
    });
  });
  useOldNumbers(() => !!known.value?.known && waiting.value);
  const region = useReadRegion({
    keys: () => [SNAPSHOTS_KEY, ...recorded.keys(), ...loose.keys()],
    ready: () => !missing.value,
  });
  return {
    tab: known,
    isLoading: computed(() => waiting.value && !told.value),
    isMissing: computed(() => told.value && !!known.value && !known.value.known),
    retry: region.retry,
    retrying: region.retrying,
  };
}
