import { computed, type ComputedRef } from 'vue';
import { useQuery } from '@tanstack/vue-query';
import type { ExpenseCategoryDto } from '@magermoney/contracts';
import { useApi } from '@/shared/api/use-api';
import { expensesApi } from '../infrastructure/expenses-api';

export const EXPENSE_CATEGORIES_KEY = ['expense-categories'] as const;

export function useExpenseCategories(): {
  categories: ComputedRef<ExpenseCategoryDto[]>;
  loaded: ComputedRef<boolean>;
} {
  const api = expensesApi(useApi());
  const query = useQuery({ queryKey: EXPENSE_CATEGORIES_KEY, queryFn: api.categories });
  return {
    loaded: computed(() => query.data.value !== undefined),
    categories: computed(() => query.data.value ?? []),
  };
}
