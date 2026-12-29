import { useMutation, useQueryClient } from '@tanstack/vue-query';
import type { CreateTransferInput, TransferDto, UpdateTransferInput } from '@magermoney/contracts';
import { JOURNAL_SCOPE } from '@/modules/accounts/offline';
import {
  answeredOrParked,
  pendingUnlessParked,
  sendRegistered,
  settledOrParked,
} from '@/shared/api/offline-write';
import { deletionOver, editOver } from '@/shared/api/edits';
import { useIntent } from '@/shared/api/idempotency';
import { useApi, useOwnerId } from '@/shared/api/use-api';
import { madeAfter } from '@/shared/api/written';
import {
  CREATE_TRANSFER_KEY,
  DELETE_TRANSFER_KEY,
  registerTransferMutations,
  transferRecord,
  UPDATE_TRANSFER_KEY,
  type CreateTransferVars,
  type DeleteTransferVars,
  type UpdateTransferVars,
} from './mutation-defaults';
import { transferMoves } from './optimistic-transfer';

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
  const intent = useIntent<CreateTransferInput>('transfer');
  return {
    /** Resolves with the transfer, or `'parked'` when it is waiting for a connection, so the sheet can close. */
    create: (typed: CreateTransferInput) =>
      intent.send(typed, (idempotencyKey, input) =>
        answeredOrParked(
          m.mutateAsync({
            ownerId: ownerId(),
            input,
            idempotencyKey,
            ...madeAfter(qc, JOURNAL_SCOPE),
          }),
          m,
        ),
      ),
    /** Takes back the transfer just made, for its owner alone, when the sheet may be long gone. */
    undoOf: (made: TransferDto) => {
      const vars = deletionOf(ownerId(), made);
      return () => sendRegistered(qc, DELETE_TRANSFER_KEY, vars());
    },
    fresh: intent.fresh,
    // A parked transfer is not pending on anything the person should wait for.
    isPending: pendingUnlessParked(m),
  };
}
/** Correcting a transfer parks offline and waits its turn in the journal's queue, like making one. */
export function useUpdateTransfer() {
  const qc = useQueryClient();
  const ownerId = useOwnerId();
  registerTransferMutations(qc, useApi(), ownerId);
  const m = useMutation<TransferDto, Error, UpdateTransferVars>({
    mutationKey: UPDATE_TRANSFER_KEY,
  });
  return {
    /** Resolves `'parked'` when the correction is waiting for a connection, so the sheet can close. */
    update: (id: string, input: UpdateTransferInput, seen: TransferDto) =>
      settledOrParked(
        m.mutateAsync({
          ownerId: ownerId(),
          id,
          input,
          edit: editOver(transferRecord(id), seen, input),
          moves: transferMoves(seen, input),
        }),
        m,
      ),
    // A parked write is not pending on anything the person should wait for; a queued one is.
    isPending: pendingUnlessParked(m),
  };
}

/** A deletion of the transfer as the person sees it, put in order when it is asked for. */
const deletionOf = (ownerId: string | null, seen: TransferDto) => (): DeleteTransferVars => ({
  ownerId,
  id: seen.id,
  edit: deletionOver(transferRecord(seen.id), seen),
});

/** Taking a transfer back, parked and queued the same way. */
export function useDeleteTransfer() {
  const qc = useQueryClient();
  const ownerId = useOwnerId();
  registerTransferMutations(qc, useApi(), ownerId);
  const m = useMutation<void, Error, DeleteTransferVars>({ mutationKey: DELETE_TRANSFER_KEY });
  return {
    /** Resolves `'parked'` when the delete is waiting for a connection, so the sheet can close. */
    remove: (seen: TransferDto) => settledOrParked(m.mutateAsync(deletionOf(ownerId(), seen)()), m),
    isPending: pendingUnlessParked(m),
  };
}
