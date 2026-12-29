import { computed, type ComputedRef } from 'vue';
import { useQuery } from '@tanstack/vue-query';
import type { GoalDto } from '@magermoney/contracts';
import { Money } from '@magermoney/domain';
import type { FundingGoal } from './funding';
import { useGoalTarget } from './use-goal-target';
import { useCurrencyRegistry } from '@/modules/currencies';
import { useApi } from '@/shared/api/use-api';
import { toGoal } from '../domain/mappers';
import { goalsApi } from '../infrastructure/goals-api';

export const GOALS_KEY = ['goals'] as const;

/** Every goal, archived ones included: the segment decides what it shows. */
export function useGoals(): {
  goals: ComputedRef<FundingGoal[]>;
  dtos: ComputedRef<GoalDto[]>;
  isLoading: ComputedRef<boolean>;
  isError: ComputedRef<boolean>;
  refetch: () => void;
} {
  const { resolve } = useGoalTarget();
  const api = goalsApi(useApi());
  const registry = useCurrencyRegistry();
  const query = useQuery({ queryKey: GOALS_KEY, queryFn: api.list });
  const dtos = computed(() => query.data.value ?? []);
  return {
    dtos,
    goals: computed(() =>
      dtos.value.map((d): FundingGoal => {
        const goal = toGoal(d, registry.value);
        if (!d.targetRule) return goal;
        const result = resolve(d.targetRule, goal.target.currency);
        return {
          ...goal,
          achievedAt: null,
          ...result,
          target: result.target ?? Money.zero(goal.target.currency),
        };
      }),
    ),
    isLoading: computed(() => query.isLoading.value),
    isError: computed(() => query.isError.value),
    refetch: () => void query.refetch(),
  };
}
