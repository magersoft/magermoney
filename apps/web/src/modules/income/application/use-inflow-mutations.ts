import { useMutation, useQueryClient } from '@tanstack/vue-query';
import type {
  CreatedInflowDto,
  CreateInflowInput,
  InflowDto,
  UpdateInflowInput,
} from '@magermoney/contracts';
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
  CREATE_INFLOW_KEY,
  DELETE_INFLOW_KEY,
  inflowRecord,
  registerIncomeMutations,
  UPDATE_INFLOW_KEY,
  type CreateInflowVars,
  type DeleteInflowVars,
  type UpdateInflowVars,
} from './mutation-defaults';
import { inflowMoves } from './optimistic-inflow';

/**
 * What recording an inflow does — the POST, the optimistic receipt and balance,
 * the rollback — lives in the client's mutation defaults, so one that paused
 * offline and was restored from IndexedDB behaves exactly like one this screen
 * started.
 */
export function useCreateInflow() {
  const qc = useQueryClient();
  const ownerId = useOwnerId();
  registerIncomeMutations(qc, useApi(), ownerId);
  const m = useMutation<CreatedInflowDto, Error, CreateInflowVars>({
    mutationKey: CREATE_INFLOW_KEY,
  });
  const intent = useIntent<CreateInflowInput>('inflow');
  return {
    /** Resolves with the inflow, or `'parked'` when the write is waiting for a connection, so the sheet can close. */
    create: (typed: CreateInflowInput) =>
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
    /** Takes back the inflow just made, for its owner alone, when the sheet may be long gone. */
    undoOf: (created: CreatedInflowDto) => {
      /* No field of the record: a deletion that names it would ask about a change there never was. */
      const made = { ...created };
      delete made.closedMonth;
      delete made.undoPayday;
      const vars = deletionOf(ownerId(), made);
      return () =>
        sendRegistered(qc, DELETE_INFLOW_KEY, {
          ...vars(),
          undoPayday: created.undoPayday,
          sourceId: created.incomeSourceId,
        });
    },
    fresh: intent.fresh,
    // A parked write is not pending on anything the person should wait for; a queued one is.
    isPending: pendingUnlessParked(m),
  };
}

/**
 * Correcting a receipt — a typo in the amount, the wrong day — parks offline
 * like recording one, and waits in the journal's queue behind its own create
 * when that create has not gone out yet.
 */
export function useUpdateInflow() {
  const qc = useQueryClient();
  const ownerId = useOwnerId();
  registerIncomeMutations(qc, useApi(), ownerId);
  const m = useMutation<InflowDto, Error, UpdateInflowVars>({ mutationKey: UPDATE_INFLOW_KEY });
  return {
    /** Resolves `'parked'` when the correction is waiting for a connection, so the sheet can close. */
    update: (id: string, input: UpdateInflowInput, accountIds: string[], seen: InflowDto) =>
      settledOrParked(
        m.mutateAsync({
          ownerId: ownerId(),
          id,
          input,
          accountIds,
          edit: editOver(inflowRecord(id), seen, input),
          moves: inflowMoves(seen, input),
        }),
        m,
      ),
    // A parked write is not pending on anything the person should wait for; a queued one is.
    isPending: pendingUnlessParked(m),
  };
}

/** A deletion of the receipt as the person sees it, put in order when it is asked for. */
const deletionOf = (ownerId: string | null, seen: InflowDto) => (): DeleteInflowVars => ({
  ownerId,
  id: seen.id,
  accountIds: seen.accountId ? [seen.accountId] : [],
  edit: deletionOver(inflowRecord(seen.id), seen),
});

/** Taking a receipt back, parked and queued the same way. */
export function useDeleteInflow() {
  const qc = useQueryClient();
  const ownerId = useOwnerId();
  registerIncomeMutations(qc, useApi(), ownerId);
  const m = useMutation<void, Error, DeleteInflowVars>({ mutationKey: DELETE_INFLOW_KEY });
  return {
    /** Resolves `'parked'` when the delete is waiting for a connection, so the sheet can close. */
    remove: (seen: InflowDto) => settledOrParked(m.mutateAsync(deletionOf(ownerId(), seen)()), m),
    isPending: pendingUnlessParked(m),
  };
}
