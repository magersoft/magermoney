import { Decimal } from '@magermoney/domain';
import type { QueryClient } from '@tanstack/vue-query';
import { TRANSFERS_KEY } from './use-transfers';
import { useJournalCreate } from '@/shared/api/journal-create';
import { useMutation, useQueryClient } from '@tanstack/vue-query';
import type {
  AccountDto,
  CreateTransferInput,
  TransferDto,
  UpdateTransferInput,
} from '@magermoney/contracts';
import { ACCOUNTS_KEY, shiftBalances, JOURNAL_SCOPE } from '@/modules/accounts/offline';
import { pendingUnlessParked, sendRegistered, settledOrParked } from '@/shared/api/offline-write';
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

// A transfer has no optimistic row. Apply both sides once, and only to
// balances that have not been read or changed since this press.
function confirmedTransfer(qc: QueryClient) {
  const then = qc.getQueryState(ACCOUNTS_KEY)?.dataUpdateCount;
  return (saved: TransferDto) => {
    if (qc.getQueryState(ACCOUNTS_KEY)?.dataUpdateCount !== then) return false;
    const { fromAccountId, toAccountId, amountSent, amountReceived } = saved;
    void qc.cancelQueries({ queryKey: ACCOUNTS_KEY, fetchStatus: 'fetching' });
    void qc.cancelQueries({ queryKey: TRANSFERS_KEY, fetchStatus: 'fetching' });
    qc.setQueryData<AccountDto[]>(
      ACCOUNTS_KEY,
      (list) =>
        list &&
        shiftBalances(list, [
          { accountId: fromAccountId, by: new Decimal(amountSent).negated() },
          { accountId: toAccountId, by: new Decimal(amountReceived) },
        ]),
    );
    for (const [key, list] of qc.getQueriesData<TransferDto[]>({ queryKey: TRANSFERS_KEY })) {
      if (
        Array.isArray(list) &&
        (key[1] === 'all' || key[1] === fromAccountId || key[1] === toAccountId) &&
        !list.some((t) => t.id === saved.id)
      )
        qc.setQueryData(key, [saved, ...list]);
    }
    return true;
  };
}

/**
 * What a new transfer does lives in the client's mutation defaults, so one made
 * offline can be restored from IndexedDB and replayed without this screen.
 */
export function useCreateTransfer() {
  const qc = useQueryClient();
  const ownerId = useOwnerId();
  registerTransferMutations(qc, useApi(), ownerId);
  const m = useJournalCreate<TransferDto, CreateTransferVars>(qc, CREATE_TRANSFER_KEY, ownerId);
  const intent = useIntent<CreateTransferInput>('transfer');
  return {
    /** Resolves with the transfer, or `'parked'` when it is waiting for a connection, so the sheet can close. */
    create: (typed: CreateTransferInput) =>
      intent.send(typed, (idempotencyKey, input) =>
        m.send(
          {
            ownerId: ownerId(),
            input,
            idempotencyKey,
            ...madeAfter(qc, JOURNAL_SCOPE),
          },
          confirmedTransfer(qc),
        ),
      ),
    /** Takes back the transfer just made, for its owner alone, when the sheet may be long gone. */
    undoOf: (made: TransferDto) => {
      const vars = deletionOf(ownerId(), made);
      return () => sendRegistered(qc, DELETE_TRANSFER_KEY, vars());
    },
    fresh: intent.fresh,
    // A parked transfer is not pending on anything the person should wait for.
    isPending: m.isPending,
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
