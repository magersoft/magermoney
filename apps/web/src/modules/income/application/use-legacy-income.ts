import { useQuery } from '@tanstack/vue-query';
import { useApi } from '@/shared/api/use-api';
import { inflowsApi } from '../infrastructure/inflows-api';

// A separate cache: optimistic journal patches visit every key under ['inflows'].
export const LEGACY_INCOME_KEY = ['legacy-income'] as const;
export function useLegacyIncome() {
  const api = inflowsApi(useApi());
  return useQuery({ queryKey: LEGACY_INCOME_KEY, queryFn: api.legacy });
}
