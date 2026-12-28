import { computed, type ComputedRef, type Ref } from 'vue';
import type { AccountDto, BalanceEntryDto } from '@magermoney/contracts';
import {
  addMonths,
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
import { toAccount, useBalanceJournals } from '@/modules/accounts';
import { useCurrencyRegistry } from '@/modules/currencies';
import { useRates } from '@/modules/rates';
import { localDay, todayIso } from '@/shared/dates/today';

/** A year to draw, and the month before it, which the first of them grew from. */
export const FUNDED_MONTHS = 13;

/** The balances of one linked account as the domain reads them: by the local day, oldest first. */
const toJournal = (
  account: AccountDto,
  entries: readonly BalanceEntryDto[],
  registry: CurrencyRegistry,
): FundingJournal => ({
  currency: toAccount(account, registry).balance.currency,
  entries: [...entries]
    .sort((a, b) => a.recordedAt.localeCompare(b.recordedAt) || a.id.localeCompare(b.id))
    .map((e) => ({ day: localDay(e.recordedAt), amount: e.amount })),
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
  const registry = useCurrencyRegistry();
  const { journals, isLoading, isError, refetch } = useBalanceJournals(() =>
    linked.value.map((a) => a.id),
  );
  const pace = computed(() => (isError.value ? 'failed' : isLoading.value ? 'loading' : 'ready'));
  const months = computed(() => {
    const table = rates.table.value;
    if (!goal.value || !table || pace.value !== 'ready' || linked.value.length === 0) return [];
    const now = monthOf(todayIso());
    return fundedMonths(
      goal.value.target.currency,
      linked.value.map((a, i) => toJournal(a, journals.value[i] ?? [], registry.value)),
      table,
      Array.from({ length: FUNDED_MONTHS }, (_, i) => addMonths(now, i + 1 - FUNDED_MONTHS)),
    );
  });
  /* The month going on has not been paid into yet, or not all of it. */
  const measured = computed(() => goalPace(months.value.slice(0, -1)));
  return {
    outlook: computed(() =>
      goal.value && progress.value
        ? goalOutlook(goal.value, progress.value, linked.value.length, measured.value, todayIso())
        : undefined,
    ),
    pace,
    measured,
    months,
    retry: refetch,
  };
}
