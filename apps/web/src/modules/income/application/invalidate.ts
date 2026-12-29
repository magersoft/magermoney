import type { QueryClient } from '@tanstack/vue-query';
import { ACCOUNTS_KEY, balancesKey, JOURNAL_SCOPE } from '@/modules/accounts/offline';
import { invalidateWhenDrained } from '@/shared/api/write-queue';
import { INCOME_SOURCES_KEY } from './use-income-sources';
import { INFLOWS_KEY } from './use-inflows';

/**
 * An inflow that credits an Account writes a Balance entry, so changing it
 * changes that Account's balance and journal too. `accountIds` names the
 * Accounts involved — the one it was on and the one it moves to.
 *
 * Every inflow write is in the journal's queue, so the refetch waits until the
 * queue has drained: a refetch between two queued writes would undo the second
 * one's optimistic patch on screen.
 *
 * The keys come from `@/modules/accounts/offline`, not the accounts barrel:
 * this file is reached from `income/offline.ts`, which the composition root
 * loads statically, and the barrel would drag every accounts screen into the
 * entry chunk.
 */
export const invalidateAfterInflow = (
  qc: QueryClient,
  accountIds: readonly string[],
  payday = false,
): Promise<unknown> =>
  invalidateWhenDrained(qc, JOURNAL_SCOPE.id, [
    INFLOWS_KEY,
    ...(payday ? [INCOME_SOURCES_KEY] : []),
    ...(accountIds.length > 0 ? [ACCOUNTS_KEY] : []),
    ...accountIds.map((id) => balancesKey(id)),
  ]);
