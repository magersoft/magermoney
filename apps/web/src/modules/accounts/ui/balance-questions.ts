import type { QueryClient } from '@tanstack/vue-query';
import { BudgetDtoSchema } from '@magermoney/contracts';
import { BUDGETS_KEY } from '@/modules/budgets';
import { listOf, parse, type ApiClient } from '@/shared/api/client';
import { localDay } from '@/shared/dates/today';
import { activeBudgets, type Distribution } from '../application/distribution';
export { default as BalanceDistribution } from './BalanceDistribution.vue';

/** Usually Home has read the budgets already. A direct visit to an account may not have. */
export async function offer(
  client: QueryClient,
  api: ApiClient,
  account: Distribution['account'],
  entry: Distribution['entry'],
): Promise<Distribution | null> {
  const day = localDay(entry.recordedAt);
  const list = await client.ensureQueryData({
    queryKey: BUDGETS_KEY,
    networkMode: 'always',
    retry: false,
    queryFn: async () =>
      parse(await api.fetch('/budgets', { method: 'GET' }), listOf(BudgetDtoSchema)),
  });
  const budgets = activeBudgets(list, day);
  return budgets.length ? { account, entry, day, budgets } : null;
}
