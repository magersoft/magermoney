import { computed } from 'vue';
import { useMutationState } from '@tanstack/vue-query';
import type { CreateSpendInput } from '@magermoney/contracts';
import type { WrittenVars } from '@/shared/api/written';

/** Recording a Spend survives a closed tab, as recording a balance does. */
export const CREATE_SPEND_KEY = ['spends', 'create'] as const;

export interface CreateSpendVars extends WrittenVars {
  /** Who made it; checked against the session before it is sent, never part of the body. */
  ownerId: string | null;
  input: CreateSpendInput;
  /** The price known at the press. Null means the rate is missing. */
  accountAmount?: string | null;
  /** In the budget currency at the rate of the purchase day. */
  budgetAmount?: string | null;
  idempotencyKey: string;
}

/** A Spend made here that the server has not answered for yet. */
export interface WaitingSpend {
  key: string;
  input: CreateSpendInput;
  /** The price known at the press. Null means the rate is missing. */
  accountAmount?: string | null;
  /** In the budget currency at the rate of the purchase day. */
  budgetAmount?: string | null;
  /** When it was made. */
  at: string;
}

/** They are in the queue and in no list. A refused one is in neither. */
export const useWaitingSpends = () =>
  useMutationState<WaitingSpend>({
    filters: { mutationKey: CREATE_SPEND_KEY, status: 'pending' },
    select: ({ state }) => {
      const { idempotencyKey, input, accountAmount, budgetAmount } =
        state.variables as unknown as CreateSpendVars;
      return {
        key: idempotencyKey,
        input,
        ...(budgetAmount !== undefined && { budgetAmount }),
        ...(accountAmount !== undefined && { accountAmount }),
        at: new Date(state.submittedAt).toISOString(),
      };
    },
  });

/** The account list carries a local debit before its price is confirmed. */
export function usePendingDebit() {
  const waiting = useWaitingSpends();
  return computed(() => {
    const debits = waiting.value.filter((row) => row.input.way === 'debit');
    if (debits.some((row) => row.accountAmount === null)) return 'unpriced';
    return debits.length ? 'approx' : undefined;
  });
}
