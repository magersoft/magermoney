import { computed, toValue, type ComputedRef, type MaybeRefOrGetter } from 'vue';
import {
  closeWindow,
  compareMonths,
  monthPlannedOutgoUsd,
  monthResult,
  previewSnapshot,
  snapshotCapital,
  type Money,
  type MonthResult,
  type Snapshot,
  type YearMonth,
} from '@magermoney/domain';
import { toAccount, useAccounts } from '@/modules/accounts';
import { useBudgets } from '@/modules/budgets';
import { toRate, useCurrencyRegistry } from '@/modules/currencies';
import { useExpenses } from '@/modules/expenses';
import { useIncomeSources, useInflows } from '@/modules/income';
import { todayIso, useDisplayCurrency, useRateHistory, useRates } from '@/modules/rates';
import { useSnapshots } from './use-snapshots';

/** What could not be priced, by the names the person knows them by. */
export interface Unpriced {
  accounts: string[];
  /** The sources of the receipts left out of the Inflows. */
  inflows: string[];
}

/**
 * What closing `month` today would show, before anything is stored: the
 * Snapshot the server would take now (`previewSnapshot`, with the plan frozen
 * by `monthPlannedOutgoUsd`), set against the month before it. For a close
 * that is the latest Snapshot; for a retake of the latest one, the Snapshot
 * before it. Live: a balance recorded on the first step reaches it through the
 * accounts list.
 */
export function useClosePreview(month: MaybeRefOrGetter<YearMonth | null>): {
  /**
   * Null without a month, and until every answer it is made from is there: a
   * list still waiting for the connection is not an empty one, and counting
   * it as nothing would preview a capital of zero or a month with no plan.
   */
  preview: ComputedRef<MonthResult | null>;
  /** The month before's capital: what "then" is. Null with nothing before, or when it cannot be shown in the display currency. */
  before: ComputedRef<Money | null>;
  /** The currency the plan has no rate for today: the server would refuse the close with it. */
  unpricedPlan: ComputedRef<string | null>;
  unpriced: ComputedRef<Unpriced>;
  isLoading: ComputedRef<boolean>;
  isError: ComputedRef<boolean>;
  refetch: () => void;
} {
  const today = todayIso();
  const snapshots = useSnapshots();
  const accounts = useAccounts();
  const rates = useRates();
  const expenses = useExpenses();
  const budgets = useBudgets();
  const sources = useIncomeSources();
  const registry = useCurrencyRegistry();
  const { current } = useDisplayCurrency();
  const display = computed(() => registry.value.get(current.value).unwrapOr(null));

  const target = computed(() => toValue(month));
  const previous = computed((): Snapshot | null => {
    const m = target.value;
    if (!m) return null;
    return snapshots.snapshots.value.findLast((s) => compareMonths(s.month, m) < 0) ?? null;
  });
  const window = computed(() =>
    target.value ? closeWindow(previous.value, target.value, today) : null,
  );
  const inflows = useInflows(() => ({ from: window.value?.from, to: today }), {
    enabled: () => window.value !== null,
  });
  const rateHistory = useRateHistory(() => window.value?.from ?? null, today);

  const plan = computed(() => {
    const m = target.value;
    const table = rates.table.value;
    if (!m || !table) return null;
    return monthPlannedOutgoUsd({
      expenses: expenses.expenses.value,
      budgets: budgets.budgets.value,
      month: m,
      table,
      registry: registry.value,
    });
  });

  const arrived = computed(
    () =>
      snapshots.isLoaded.value &&
      accounts.isLoaded.value &&
      expenses.isLoaded.value &&
      budgets.isLoaded.value &&
      sources.isLoaded.value &&
      inflows.isLoaded.value,
  );

  const preview = computed(() => {
    const m = target.value;
    const history = rateHistory.history.value;
    if (!m || !display.value || !rates.table.value || !history || !arrived.value) return null;
    const snapshot = previewSnapshot({
      month: m,
      today,
      accounts: accounts.accounts.value.map((a) => toAccount(a, registry.value)),
      rates: rates.rows.value.map(toRate),
      plannedOutgoUsd: plan.value?.isOk() ? plan.value.value : null,
      comment: null,
    });
    return monthResult({
      previous: previous.value,
      current: snapshot,
      inflows: inflows.inflows.value,
      history,
      display: display.value,
      registry: registry.value,
    });
  });

  const unpriced = computed((): Unpriced => {
    const ids = preview.value?.unconvertible ?? { accounts: [], inflows: [] };
    const accountName = new Map(accounts.accounts.value.map((a) => [a.id, a.name]));
    const sourceName = new Map(sources.sources.value.map((s) => [s.id, s.name]));
    const sourceOf = new Map(inflows.inflows.value.map((f) => [f.id, f.incomeSourceId]));
    const names = (list: (string | undefined)[]) => [
      ...new Set(list.filter((n): n is string => n !== undefined)),
    ];
    return {
      accounts: names(ids.accounts.map((id) => accountName.get(id))),
      inflows: names(ids.inflows.map((id) => sourceName.get(sourceOf.get(id) ?? ''))),
    };
  });

  const queries = [snapshots, accounts, rates, expenses, budgets, sources, inflows, rateHistory];
  /* The window's lists only once there is a window: `refetch` runs a disabled query too. */
  const always = [snapshots, accounts, rates, expenses, budgets, sources];
  return {
    preview,
    before: computed(() =>
      previous.value && display.value
        ? snapshotCapital(previous.value, display.value, registry.value).total
        : null,
    ),
    unpricedPlan: computed(() =>
      plan.value?.isErr() && plan.value.error.code === 'RATE_MISSING'
        ? plan.value.error.base
        : null,
    ),
    unpriced,
    isLoading: computed(() => queries.some((q) => q.isLoading.value)),
    isError: computed(() => queries.some((q) => q.isError.value)),
    refetch: () => (window.value ? queries : always).forEach((q) => q.refetch()),
  };
}
