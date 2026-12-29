import { useMutation, useQueryClient } from '@tanstack/vue-query';
import type {
  BalanceEntryDto,
  RecordBalanceInput,
  UpdateBalanceInput,
} from '@magermoney/contracts';
import {
  answeredOrParked,
  pendingUnlessParked,
  sendRegistered,
  settledOrParked,
} from '@/shared/api/offline-write';
import { deletionOver, editOver, type SeenRecord } from '@/shared/api/edits';
import { useIntent } from '@/shared/api/idempotency';
import { useApi, useOwnerId } from '@/shared/api/use-api';
import { madeAfter } from '@/shared/api/written';
import {
  balanceRecord,
  DELETE_BALANCE_KEY,
  EDIT_BALANCE_KEY,
  JOURNAL_SCOPE,
  RECORD_BALANCE_KEY,
  registerAccountMutations,
  type DeleteBalanceVars,
  type EditBalanceVars,
  type RecordBalanceVars,
} from './mutation-defaults';

/**
 * Recording a balance is the most frequent thing a person does here. What the
 * mutation does — the POST, the optimistic patch, the rollback — lives in the
 * client's mutation defaults, so a mutation that paused offline and was
 * restored from IndexedDB behaves exactly like one this screen started.
 */
export function useRecordBalance() {
  const qc = useQueryClient();
  const ownerId = useOwnerId();
  registerAccountMutations(qc, useApi(), ownerId);
  const m = useMutation<BalanceEntryDto, Error, RecordBalanceVars>({
    mutationKey: RECORD_BALANCE_KEY,
  });
  /* When it was pressed is not what was written: a repeat is the same balance, and goes out as it was. */
  const intent = useIntent<{ id: string; input: RecordBalanceInput }>('balance', (typed) => ({
    ...typed,
    input: { ...typed.input, activeAt: undefined },
  }));
  return {
    /** Resolves with the entry, or `'parked'` when the write is waiting for a connection, so the sheet can close. */
    record: (accountId: string, typed: RecordBalanceInput) =>
      intent.send({ id: accountId, input: typed }, (idempotencyKey, { id, input }) =>
        answeredOrParked(
          m.mutateAsync({
            ownerId: ownerId(),
            id,
            input,
            idempotencyKey,
            ...madeAfter(qc, JOURNAL_SCOPE),
          }),
          m,
        ),
      ),
    /** Takes back the entry just made, for its owner alone, when the sheet may be long gone. */
    undoOf: (made: BalanceEntryDto) => {
      const vars = deletionOf(ownerId(), made);
      return () => sendRegistered(qc, DELETE_BALANCE_KEY, vars());
    },
    fresh: intent.fresh,
    // A parked write is not pending on anything the person should wait for; a queued one is.
    isPending: pendingUnlessParked(m),
  };
}

/**
 * Correcting the newest entry. Like recording one, it is parked when there is
 * no connection and sent by itself later, and it waits its turn in the
 * journal's queue behind any write made before it.
 */
export function useEditBalance() {
  const qc = useQueryClient();
  const ownerId = useOwnerId();
  registerAccountMutations(qc, useApi(), ownerId);
  const m = useMutation<BalanceEntryDto, Error, EditBalanceVars>({
    mutationKey: EDIT_BALANCE_KEY,
  });
  return {
    /** Resolves `'parked'` when the correction is waiting for a connection, so the sheet can close. */
    edit: (accountId: string, entryId: string, input: UpdateBalanceInput, seen: SeenRecord) =>
      settledOrParked(
        m.mutateAsync({
          ownerId: ownerId(),
          accountId,
          entryId,
          input,
          edit: editOver(balanceRecord(entryId), seen, input),
        }),
        m,
      ),
    // A parked write is not pending on anything the person should wait for; a queued one is.
    isPending: pendingUnlessParked(m),
  };
}

/** A deletion of the entry as the person sees it, put in order when it is asked for. */
const deletionOf = (ownerId: string | null, seen: BalanceEntryDto) => (): DeleteBalanceVars => ({
  ownerId,
  accountId: seen.accountId,
  entryId: seen.id,
  edit: deletionOver(balanceRecord(seen.id), seen),
});

/** Taking the newest entry back, parked and queued the same way. */
export function useDeleteBalance() {
  const qc = useQueryClient();
  const ownerId = useOwnerId();
  registerAccountMutations(qc, useApi(), ownerId);
  const m = useMutation<void, Error, DeleteBalanceVars>({ mutationKey: DELETE_BALANCE_KEY });
  return {
    /** Resolves `'parked'` when the delete is waiting for a connection, so the sheet can close. */
    remove: (seen: BalanceEntryDto) =>
      settledOrParked(m.mutateAsync(deletionOf(ownerId(), seen)()), m),
    isPending: pendingUnlessParked(m),
  };
}
