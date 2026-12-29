import { computed, type ComputedRef, type Ref } from 'vue';
import type { AccountDto } from '@magermoney/contracts';
import {
  goalProgress,
  type CurrencyRegistry,
  type Goal,
  type GoalProgress,
  type RateTable,
} from '@magermoney/domain';
import { toAccount, useAccounts } from '@/modules/accounts';
import { useCurrencyRegistry } from '@/modules/currencies';
import { amountsHidden } from '@magermoney/ui';
import { links, splitOf, type FundingGoal } from './funding';
import { useGoals } from './use-goals';
import { useRates } from '@/modules/rates';

/**
 * What a goal holds. The API does not serve it (ADR 0003): it is the balances
 * of the accounts linked to the goal, converted into the goal's own currency at
 * today's rates, and rates are a client concern.
 *
 * Pure, so the segment and the goal's own screen compute the same number the
 * same way, and a test can pin both without a query client.
 */
export function progressOf(
  goal: FundingGoal,
  accounts: readonly AccountDto[],
  table: RateTable | undefined,
  registry: CurrencyRegistry,
  split?: ReturnType<typeof splitOf>,
): GoalProgress | undefined {
  if (!table || goal.issue) return undefined;
  const parts = split?.get(goal.id);
  if (parts && [...parts.values()].includes(null)) return undefined;
  const linked = accounts.filter((a) => links(a).includes(goal.id));
  return goalProgress(
    goal,
    linked.map((a) => {
      const account = toAccount(a, registry);
      return { ...account, balance: parts?.get(a.id) ?? account.balance };
    }),
    table,
    linked.filter((a) => a.balance === null).map((a) => a.id),
    parts?.rounding,
  );
}

export function useGoalProgress(goal: Ref<Goal | undefined>): {
  progress: ComputedRef<GoalProgress | undefined>;
  blocked: ComputedRef<boolean>;
  isLoading: ComputedRef<boolean>;
  isError: ComputedRef<boolean>;
} {
  const { accounts: dtos, isLoaded, isLoading, isError } = useAccounts();
  const rates = useRates();
  const { goals } = useGoals();
  const registry = useCurrencyRegistry();
  const split = computed(() =>
    rates.table.value && isLoaded.value && !amountsHidden()
      ? splitOf(goals.value, dtos.value, rates.table.value, registry.value)
      : undefined,
  );
  return {
    blocked: computed(
      () =>
        !!goal.value &&
        !!split.value &&
        [...(split.value.get(goal.value.id)?.values() ?? [])].includes(null),
    ),
    progress: computed(() =>
      goal.value && isLoaded.value
        ? progressOf(goal.value, dtos.value, rates.table.value, registry.value, split.value)
        : undefined,
    ),
    isLoading: computed(() => isLoading.value || rates.isLoading.value),
    isError: computed(() => isError.value || rates.isError.value),
  };
}
