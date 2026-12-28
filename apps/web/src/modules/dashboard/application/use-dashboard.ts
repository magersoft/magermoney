import { computed, type ComputedRef } from 'vue';
import {
  RateHistory,
  addDays,
  closeReminder,
  firstOfMonth,
  lastOfMonth,
  type CloseReminder,
} from '@magermoney/domain';
import { useAccounts, useCapitalSummary } from '@/modules/accounts';
import { useAssets } from '@/modules/assets';
import { useBudgets } from '@/modules/budgets';
import { useCurrencyRegistry } from '@/modules/currencies';
import { useExpenses } from '@/modules/expenses';
import { useIncomeSources, useInflows } from '@/modules/income';
import {
  conversionRates,
  type RateDay,
  todayIso,
  useDisplayCurrency,
  useRateHistory,
  useRates,
} from '@/modules/rates';
import {
  useCapitalHistory,
  useClosableMonth,
  useMonthSavings,
  useSnapshots,
  type CapitalMonth,
} from '@/modules/snapshots';
import { planCurrencies } from '@/shared/money/plan-currencies';
import { useReadRegion, type ScreenState } from '@/shared/query/screen-state';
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
  retry: () => Promise<void>;
  retrying: ComputedRef<boolean>;
  empty: ComputedRef<boolean>;
  /** The day of the oldest rate used anywhere on Home. */
  rateDate: ComputedRef<RateDay | undefined>;
  /** The money on the accounts, month by month up to now; null while a list is on its way. */
  history: ComputedRef<CapitalMonth[] | null>;
  /**
   * Whether last month can be closed yet, or null when there is nothing to
   * close: no month is due, the months have not arrived, or there is no
   * active account to close one with (the server would refuse it).
   */
  reminder: ComputedRef<CloseReminder | null>;
} {
  const today = todayIso();
  const capital = useCapitalSummary();
  const assets = useAssets();
  const sources = useIncomeSources();
  const expenses = useExpenses();
  const budgets = useBudgets();
  const lastMonthEnd = addDays(firstOfMonth(today), -1);
  /* Two months in one window: the income tile is this month against the last. */
  const span = {
    from: firstOfMonth(lastMonthEnd),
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
  const accounts = useAccounts();
  const snapshots = useSnapshots();
  const { closable } = useClosableMonth(snapshots);
  const savings = useMonthSavings(snapshots);
  const { history: capitalMonths } = useCapitalHistory(snapshots);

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
  /*
   * The months hold the screen back only while their first answer is on its
   * way, so the second tile does not swap from the plan to the savings in
   * front of the person. Months that fail or wait for a connection are no
   * months: the tile stays the plan, and Home is never held back by them.
   */
  const model = computed(() =>
    snapshots.isLoading.value ||
    !assets.isLoaded.value ||
    !sources.isLoaded.value ||
    !expenses.isLoaded.value ||
    !budgets.isLoaded.value ||
    !inflows.isLoaded.value
      ? undefined
      : buildDashboard({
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
          savings: savings.months.value,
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
    ...useReadRegion({ ready: () => model.value !== undefined, failed: () => isError.value }),
    // No figure, sign or balance determines what the person sees under the mask.
    empty: computed(
      () =>
        accounts.accounts.value.length === 0 &&
        assets.assets.value.length === 0 &&
        sources.sources.value.length === 0 &&
        expenses.expenses.value.length === 0 &&
        budgets.budgets.value.length === 0 &&
        inflows.inflows.value.length === 0 &&
        snapshots.snapshots.value.length === 0,
    ),
    rateDate: computed(
      () =>
        conversionRates(
          rates.rows.value,
          [
            ...accounts.accounts.value
              .filter((a) => a.archivedAt === null && a.balance !== null)
              .map((a) => a.currency),
            ...assets.assets.value.flatMap((a) =>
              a.countsInTotal && !a.archived && a.value ? [a.value.currency.code] : [],
            ),
            ...planCurrencies(
              sources.sources.value,
              expenses.expenses.value,
              budgets.budgets.value,
              today,
            ),
            // Until the saved tile takes its place, the outgo tile also prices
            // last month's expenses and limits at today's rates. Receipts use history.
            ...(model.value?.stats.saved
              ? []
              : planCurrencies([], expenses.expenses.value, budgets.budgets.value, lastMonthEnd)),
            ...(model.value?.upcoming.flatMap((day) =>
              day.events.map((e) => e.amount.currency.code),
            ) ?? []),
          ],
          current.value,
        )[0],
    ),
    history: capitalMonths,
    /*
     * The window above runs from the 1st of last month, so it holds every
     * receipt the reminder matches: pay due from the 1st to the 10th, up to
     * five days early. Lists still on their way are not empty ones: sources
     * not yet here would read "ready", receipts not yet here "waiting". Until
     * every list has answered there is no reminder, and it never holds Home back.
     */
    reminder: computed(() =>
      sources.isLoaded.value &&
      inflows.isLoaded.value &&
      accounts.accounts.value.some((a) => a.archivedAt === null)
        ? closeReminder({
            closable: closable.value,
            sources: sources.sources.value,
            inflows: inflows.inflows.value,
            today,
          })
        : null,
    ),
  };
}
