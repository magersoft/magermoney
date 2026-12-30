import { useMutationState } from '@tanstack/vue-query';
import type { CreateSpendInput } from '@magermoney/contracts';
import type { WrittenVars } from '@/shared/api/written';

/** Recording a Spend survives a closed tab, as recording a balance does. */
export const CREATE_SPEND_KEY = ['spends', 'create'] as const;

export interface CreateSpendVars extends WrittenVars {
  /** Who made it; checked against the session before it is sent, never part of the body. */
  ownerId: string | null;
  input: CreateSpendInput;
  idempotencyKey: string;
}

/** A Spend made here that the server has not answered for yet. */
export interface WaitingSpend {
  key: string;
  input: CreateSpendInput;
  /** When it was made. */
  at: string;
}

/** They are in the queue and in no list. A refused one is in neither. */
export const useWaitingSpends = () =>
  useMutationState<WaitingSpend>({
    filters: { mutationKey: CREATE_SPEND_KEY, status: 'pending' },
    select: ({ state }) => {
      const { idempotencyKey, input } = state.variables as unknown as CreateSpendVars;
      return { key: idempotencyKey, input, at: new Date(state.submittedAt).toISOString() };
    },
  });
