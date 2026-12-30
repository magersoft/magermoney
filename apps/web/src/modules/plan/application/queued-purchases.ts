import { useQueryClient } from '@tanstack/vue-query';
import type { SpendDto } from '@magermoney/contracts';
import { useBudgets } from '@/modules/budgets';
import { useWaitingSpends } from '@/modules/spends';
import { PENDING_IDS_KEY, pendingId } from '@/shared/api/pending-ids';

/** A queued purchase has no server version and cannot yet be edited. */
export type ListedSpend = Pick<
  SpendDto,
  | 'id'
  | 'spentOn'
  | 'createdAt'
  | 'accountId'
  | 'amount'
  | 'currency'
  | 'budgetId'
  | 'budgetAmount'
  | 'note'
  | 'way'
> & { pending?: boolean };

/** Overlay the journal without ever persisting a second copy in a query. */
export function useQueuedPurchases() {
  const waiting = useWaitingSpends();
  const client = useQueryClient();
  const { dtos } = useBudgets();
  // Read the id map whenever either list changes. The server row may arrive
  // before the mutation leaves the queue.
  return () => {
    const sent = client.getQueryData<Record<string, string>>(PENDING_IDS_KEY);
    return waiting.value
      .flatMap<ListedSpend>(({ input, key, at, budgetAmount }) => {
        const id = pendingId(key);
        if (sent?.[id]) return [];
        const budget = dtos.value.find((b) => b.id === input.budgetId);
        return [
          {
            id,
            pending: true,
            accountId: input.accountId,
            amount: input.amount,
            currency: input.currency,
            note: input.note ?? null,
            way: input.way,
            spentOn: input.spentOn,
            createdAt: at,
            budgetId: input.budgetId ?? null,
            budgetAmount:
              budget?.currency === input.currency ? input.amount : (budgetAmount ?? null),
          },
        ];
      })
      .reverse();
  };
}

export function withPurchases(
  list: readonly SpendDto[],
  purchases: readonly ListedSpend[],
): readonly ListedSpend[] {
  return purchases.length
    ? [...purchases, ...list].sort((a, b) => b.spentOn.localeCompare(a.spentOn))
    : list;
}
