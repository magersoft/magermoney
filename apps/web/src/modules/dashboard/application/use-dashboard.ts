import { computed, type ComputedRef } from 'vue';
import { RateHistory, addDays, firstOfMonth, lastOfMonth } from '@magermoney/domain';
import { useCapitalSummary } from '@/modules/accounts';
import { useAssets } from '@/modules/assets';
import { useBudgets } from '@/modules/budgets';
import { useCurrencyRegistry } from '@/modules/currencies';
import { useExpenses } from '@/modules/expenses';
import { useIncomeSources, useInflows } from '@/modules/income';
import { todayIso, useDisplayCurrency, useRateHistory, useRates } from '@/modules/rates';
import { useScreenState, type ScreenState } from '@/shared/query/screen-state';
import { buildDashboard, type DashboardModel } from './build-dashboard';

/** The home screen has no data of its own (CONTEXT.md, Dashboard): it composes what the other modules already hold. */
export function useDashboard(): {
  model: ComputedRef<DashboardModel | undefined>;
  isLoading: ComputedRef<boolean>;
  /** Any of the composed lists failed: every number here is derived from all of
   * them at once, so one missing answer makes the whole screen wrong rather
   * than incomplete. The screen says so instead of showing a total. */
  isError: ComputedRef<boolean>;
  refetch: () => void;
  /** What the screen can show: the numbers, a skeleton, or why neither is coming. */
  state: ComputedRef<ScreenState>;
  rateDate: ComputedRef<string>;
} {
  const today = todayIso();
  const capital = useCapitalSummary();
  const assets = useAssets();
  const sources = useIncomeSources();
  const expenses = useExpenses();
  const budgets = useBudgets();
  /* Two months in one window: the income tile is this month against the last. */
  const span = {
    from: firstOfMonth(addDays(firstOfMonth(today), -1)),
    to: lastOfMonth(today),
  };
  const inflows = useInflows(() => span);
  const rates = useRates();
  /*
   * The same window's rates, day by day, for what arrived in it. Ending at the
   * month's end rather than today keeps one key for the whole month, so the
   * answer saved on the device still serves a later day offline.
   */
  const rateHistory = useRateHistory(span.from, span.to);
  const registry = useCurrencyRegistry();
  const { current } = useDisplayCurrency();

  /*
   * The history holds the screen back only while its first answer is on its
   * way, like the rates. One that failed, or waits for a connection with
   * nothing saved, is an empty history: every receipt it would have priced is
   * named under the income tile instead of the whole screen going blank.
   */
  const history = computed(
    () =>
      rateHistory.history.value ??
      (rateHistory.isLoading.value ? undefined : new RateHistory([], registry.value)),
  );
  const model = computed(() =>
    buildDashboard({
      capital: capital.summary.value,
      assets: assets.assets.value,
      sources: sources.sources.value,
      expenses: expenses.expenses.value,
      budgets: budgets.budgets.value,
      inflows: inflows.inflows.value,
      table: rates.table.value,
      history: history.value,
      registry: registry.value,
      display: current.value,
      today,
    }),
  );
  const isError = computed(
    () =>
      capital.isError.value ||
      assets.isError.value ||
      sources.isError.value ||
      expenses.isError.value ||
      budgets.isError.value ||
      inflows.isError.value,
  );

  return {
    model,
    isLoading: computed(
      () =>
        capital.isLoading.value ||
        assets.isLoading.value ||
        sources.isLoading.value ||
        expenses.isLoading.value ||
        budgets.isLoading.value ||
        inflows.isLoading.value ||
        rateHistory.isLoading.value,
    ),
    isError,
    refetch: () => {
      capital.refetch();
      assets.refetch();
      sources.refetch();
      expenses.refetch();
      budgets.refetch();
      inflows.refetch();
      rateHistory.refetch();
    },
    state: useScreenState({ ready: () => model.value !== undefined, failed: () => isError.value }),
    rateDate: capital.rateDate,
  };
}
