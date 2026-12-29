import { computed, type ComputedRef, type Ref } from 'vue';
import type { AccountDto, BalanceEntryDto } from '@magermoney/contracts';
import {
  addMonths,
  lastDayOf,
  type RateTable,
  type YearMonth,
  fundedMonths,
  goalOutlook,
  goalPace,
  monthOf,
  type CurrencyRegistry,
  type FundedMonth,
  type FundingJournal,
  type Goal,
  type GoalOutlook,
  type GoalPace,
  type GoalProgress,
} from '@magermoney/domain';
import { links, connected, splitOf, type FundingGoal } from './funding';
import { amountsHidden } from '@magermoney/ui';
import { useGoals } from './use-goals';
import { oldestFirst, useAccounts, toAccount, useBalanceJournals } from '@/modules/accounts';
import { useCurrencyRegistry } from '@/modules/currencies';
import { useRates } from '@/modules/rates';
import { localDay, todayIso } from '@/shared/dates/today';

/** A year to draw, and the month before it, which the first of them grew from. */
export const FUNDED_MONTHS = 13;

/** The balances of one linked account as the domain reads them: by the local day, oldest first. */
export const toJournal = (
  account: AccountDto,
  entries: readonly BalanceEntryDto[],
  registry: CurrencyRegistry,
): FundingJournal => ({
  currency: toAccount(account, registry).balance.currency,
  entries: oldestFirst(entries).map((e) => ({ day: localDay(e.recordedAt), amount: e.amount })),
});

/**
 * Whether the goal gets there in time, at the pace its accounts really grew at.
 * The API does not serve it for the reason it does not serve the progress: the
 * accounts are in several currencies, and rates are a client concern (ADR 0003).
 */
export function useGoalOutlook(
  goal: Ref<Goal | undefined>,
  progress: Ref<GoalProgress | undefined>,
  linked: Ref<AccountDto[]>,
): {
  /** Undefined until the goal and its progress are known. */
  outlook: ComputedRef<GoalOutlook | undefined>;
  /** Until it is `ready` an outlook without a pace says only that the pace has not come. */
  pace: ComputedRef<'ready' | 'loading' | 'failed'>;
  measured: ComputedRef<GoalPace | null>;
  /** Oldest first, the month going on last; empty until every journal is here. */
  months: ComputedRef<FundedMonth[]>;
  retry: () => void;
} {
  const rates = useRates();
  const { goals } = useGoals();
  const { accounts } = useAccounts();
  const shared = computed(() => linked.value.some((a) => links(a).length > 1));
  const history = computed(() =>
    shared.value && goal.value
      ? connected(goal.value.id, accounts.value, goals.value)
      : linked.value,
  );
  const registry = useCurrencyRegistry();
  const { journals, isLoading, isError, refetch } = useBalanceJournals(() =>
    history.value.map((a) => a.id),
  );
  const pace = computed(() => (isError.value ? 'failed' : isLoading.value ? 'loading' : 'ready'));
  const months = computed(() => {
    const table = rates.table.value;
    if (shared.value && amountsHidden()) return [];
    if (!goal.value || !table || pace.value !== 'ready' || linked.value.length === 0) return [];
    const now = monthOf(todayIso());
    return allocatedMonths(
      goal.value,
      goals.value,
      history.value,
      history.value.map((a, i) => toJournal(a, journals.value[i] ?? [], registry.value)),
      table,
      registry.value,
      Array.from({ length: FUNDED_MONTHS }, (_, i) => addMonths(now, i + 1 - FUNDED_MONTHS)),
    );
  });
  /* The month going on has not been paid into yet, or not all of it. */
  const measured = computed(() => goalPace(months.value.slice(0, -1)));
  return {
    outlook: computed(() =>
      goal.value && progress.value
        ? goalOutlook(
            shared.value ? { ...goal.value, achievedAt: null } : goal.value,
            progress.value,
            linked.value.length,
            measured.value,
            todayIso(),
          )
        : undefined,
    ),
    pace,
    measured,
    months,
    retry: refetch,
  };
}

/** Replay the same priority order at each closing. A missing input cannot
 * become a deposit the first time somebody records it. */
export function allocatedMonths(
  goal: Goal,
  goals: readonly FundingGoal[],
  accounts: readonly AccountDto[],
  journals: FundingJournal[],
  table: RateTable,
  registry: CurrencyRegistry,
  months: YearMonth[],
): FundedMonth[] {
  const currency = goal.target.currency;
  if (!accounts.some((a) => links(a).length > 1))
    return fundedMonths(currency, journals, table, months);
  return months.map((month) => {
    const day = lastDayOf(month);
    const closing = accounts.map((a, i) => ({
      ...a,
      balance: journals[i]!.entries.findLast((e) => e.day <= day)?.amount ?? null,
    }));
    const split = splitOf(goals, closing, table, registry).get(goal.id);
    const known = closing.every((a) => a.balance !== null);
    const shares = closing.flatMap((a, i) => {
      if (!links(a).includes(goal.id)) return [];
      const value = split?.get(a.id);
      return [
        {
          currency: journals[i]!.currency,
          entries: known && value ? [{ day, amount: value.toString() }] : [],
        },
      ];
    });
    return fundedMonths(currency, shares, table, [month])[0]!;
  });
}
