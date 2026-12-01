import { computed } from 'vue';
import { useMutation, useQueryClient } from '@tanstack/vue-query';
import type { CreateTransferInput, TransferDto, UpdateTransferInput } from '@magermoney/contracts';
import { settledOrParked } from '@/shared/api/offline-write';
import { intentKey } from '@/shared/api/idempotency';
import { useApi, useOwnerId } from '@/shared/api/use-api';
import { transfersApi } from '../infrastructure/transfers-api';
import {
  CREATE_TRANSFER_KEY,
  invalidateAfterTransfer,
  registerTransferMutations,
  type CreateTransferVars,
} from './mutation-defaults';

/** A transfer changes two balances and two journals, so everything account-shaped is refetched. */
function useInvalidateAll() {
  const qc = useQueryClient();
  return () => invalidateAfterTransfer(qc);
}

/**
 * What a new transfer does lives in the client's mutation defaults, so one made
 * offline can be restored from IndexedDB and replayed without this screen.
 */
export function useCreateTransfer() {
  const qc = useQueryClient();
  const ownerId = useOwnerId();
  registerTransferMutations(qc, useApi(), ownerId);
  const m = useMutation<TransferDto, Error, CreateTransferVars>({
    mutationKey: CREATE_TRANSFER_KEY,
  });
  const intent = intentKey();
  return {
    /** Resolves `'parked'` when the transfer is waiting for a connection, so the sheet can close. */
    create: (input: CreateTransferInput) =>
      intent.send((idempotencyKey) =>
        settledOrParked(m.mutateAsync({ ownerId: ownerId(), input, idempotencyKey }), m.isPaused),
      ),
    // A parked transfer is not pending on anything the person should wait for.
    isPending: computed(() => m.isPending.value && !m.isPaused.value),
  };
}
export function useUpdateTransfer() {
  const api = transfersApi(useApi());
  const invalidate = useInvalidateAll();
  const m = useMutation({
    mutationFn: ({ id, input }: { id: string; input: UpdateTransferInput }) =>
      api.update(id, input),
    onSettled: invalidate,
  });
  return {
    update: (id: string, input: UpdateTransferInput) => m.mutateAsync({ id, input }),
    isPending: m.isPending,
  };
}
export function useDeleteTransfer() {
  const api = transfersApi(useApi());
  const invalidate = useInvalidateAll();
  const m = useMutation({ mutationFn: api.remove, onSettled: invalidate });
  return { remove: (id: string) => m.mutateAsync(id), isPending: m.isPending };
}
