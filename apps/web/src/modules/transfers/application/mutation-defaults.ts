import type { QueryClient, QueryKey } from '@tanstack/vue-query';
import type {
  AccountDto,
  CreateTransferInput,
  TransferDto,
  UpdateTransferInput,
} from '@magermoney/contracts';
import { ACCOUNTS_KEY, JOURNAL_SCOPE, shiftBalances } from '@/modules/accounts/offline';
import { sendAs, type ApiClient } from '@/shared/api/client';
import { sendDeletion, sendEdit, type EditStamp } from '@/shared/api/edits';
import {
  assertOwner,
  ForeignWriteError,
  goneIsDone,
  PARKED_OFFLINE,
} from '@/shared/api/offline-write';
import { invalidateWhenDrained } from '@/shared/api/write-queue';
import { writtenBy, type Moves, type WrittenVars } from '@/shared/api/written';
import { transfersApi } from '../infrastructure/transfers-api';
import { editedTransfer, transferShifts } from './optimistic-transfer';
import { TRANSFERS_KEY } from './use-transfers';

/** Creating a transfer survives a closed tab the same way recording a balance does. */
export const CREATE_TRANSFER_KEY = ['transfers', 'create'] as const;

export interface CreateTransferVars extends WrittenVars {
  /** Who made the transfer; checked against the session before it is sent, never part of the body. */
  ownerId: string | null;
  input: CreateTransferInput;
  /**
   * One per intent, made by the screen; the retries and the replay of a parked
   * write send this same key, so a POST whose answer was lost writes once.
   * Absent only on a write parked by a release that had no keys.
   */
  idempotencyKey?: string;
}

/** Correcting a transfer, or taking it back, survives a closed tab too. */
export const UPDATE_TRANSFER_KEY = ['transfers', 'update'] as const;
export const DELETE_TRANSFER_KEY = ['transfers', 'delete'] as const;

export interface UpdateTransferVars {
  /** Who made the write; checked against the session before it is sent, never part of the body. */
  ownerId: string | null;
  id: string;
  input: UpdateTransferInput;
  /** What it was made over (ADR 0031). Absent on one parked by a release that knew no versions. */
  edit?: EditStamp | undefined;
  /** What the transfer has on both Accounts after it. Absent on one parked by an earlier release. */
  moves?: Moves | undefined;
}
/** How an edit names its record, for the ones before and after it (`sendEdit`). */
export const transferRecord = (id: string) => `transfers/${id}`;
export interface DeleteTransferVars {
  /** Who made the write; checked against the session before it is sent, never part of the body. */
  ownerId: string | null;
  id: string;
  /** Which version of it the person has decided about. Absent on one parked by an earlier release. */
  edit?: EditStamp | undefined;
}
export interface TransfersSnapshot {
  accounts: AccountDto[] | undefined;
  lists: [QueryKey, TransferDto[] | undefined][];
}

/**
 * A transfer changes two balances and two journals, so everything account-shaped
 * is refetched — once the journal's queue has drained, so that a refetch between
 * two queued writes cannot undo the second one's optimistic patch on screen.
 */
export const invalidateAfterTransfer = (queryClient: QueryClient): Promise<unknown> =>
  invalidateWhenDrained(queryClient, JOURNAL_SCOPE.id, [ACCOUNTS_KEY, TRANSFERS_KEY]);

/**
 * Registers what the transfer writes do on the given client. Called by
 * the composition root at start-up and again by the composable, so a restored
 * mutation and a fresh one run the same code.
 */
export function registerTransferMutations(
  queryClient: QueryClient,
  client: ApiClient,
  signedInId: () => string | null = () => null,
): void {
  /** Each write goes only with a token issued to the account that made it. */
  const apiAs = (ownerId: string | null) => transfersApi(sendAs(client, ownerId));
  queryClient.setMutationDefaults(CREATE_TRANSFER_KEY, {
    ...PARKED_OFFLINE,
    scope: JOURNAL_SCOPE,
    // The owner id decides whether the transfer may be sent; the body is the input alone.
    mutationFn: (vars: CreateTransferVars, { meta }): Promise<TransferDto> => {
      const { ownerId, input, idempotencyKey } = vars;
      assertOwner(ownerId, signedInId());
      const written = writtenBy(queryClient, vars, meta);
      return apiAs(ownerId).create({ ...input, ...written }, idempotencyKey);
    },
    onSettled: (): Promise<unknown> => invalidateAfterTransfer(queryClient),
  });

  /** Every transfer list and the accounts, as they were before a write patched them. */
  const snapshot = async (): Promise<TransfersSnapshot> => {
    await Promise.all([
      queryClient.cancelQueries({ queryKey: TRANSFERS_KEY }),
      queryClient.cancelQueries({ queryKey: ACCOUNTS_KEY }),
    ]);
    return {
      accounts: queryClient.getQueryData<AccountDto[]>(ACCOUNTS_KEY),
      // Only arrays are lists; anything else under the key is not a transfer list.
      lists: queryClient
        .getQueriesData<TransferDto[]>({ queryKey: TRANSFERS_KEY })
        .filter(([, list]) => Array.isArray(list)),
    };
  };
  /** A refused write puts the snapshot back, unless it belongs to another account (see the income module). */
  const restore = (e: unknown, ctx: TransfersSnapshot | undefined): void => {
    if (!ctx || e instanceof ForeignWriteError) return;
    if (ctx.accounts) queryClient.setQueryData(ACCOUNTS_KEY, ctx.accounts);
    for (const [key, list] of ctx.lists) queryClient.setQueryData(key, list);
  };
  /**
   * The transfer changes in every list that shows it — the whole history and
   * each account's own — and both balances move by what changed. `after` is
   * `null` for a deleted transfer.
   */
  const patchTransfer = (
    ctx: TransfersSnapshot,
    id: string,
    edit: (row: TransferDto) => TransferDto | null,
  ): void => {
    const before = ctx.lists.flatMap(([, list]) => list ?? []).find((t) => t.id === id);
    if (!before) return;
    const after = edit(before);
    for (const [key, list] of ctx.lists)
      if (list?.some((t) => t.id === id))
        queryClient.setQueryData<TransferDto[]>(
          key,
          after ? list.map((t) => (t.id === id ? after : t)) : list.filter((t) => t.id !== id),
        );
    queryClient.setQueryData<AccountDto[]>(ACCOUNTS_KEY, (list) =>
      shiftBalances(list, transferShifts(before, after)),
    );
  };

  queryClient.setMutationDefaults(UPDATE_TRANSFER_KEY, {
    ...PARKED_OFFLINE,
    scope: JOURNAL_SCOPE,
    mutationFn: async ({ ownerId, id, input, edit }: UpdateTransferVars): Promise<TransferDto> => {
      assertOwner(ownerId, signedInId());
      return sendEdit(edit, input, (mine, version) => apiAs(ownerId).update(id, mine, version));
    },
    onMutate: async ({ id, input }: UpdateTransferVars): Promise<TransfersSnapshot> => {
      const ctx = await snapshot();
      patchTransfer(ctx, id, (row) => editedTransfer(row, input));
      return ctx;
    },
    onError: (e: unknown, _vars: UpdateTransferVars, ctx: TransfersSnapshot | undefined) =>
      restore(e, ctx),
    /* A note changes no balance, so nobody waits for the lists to be read again after it. */
    onSettled: (
      _d: unknown,
      _e: unknown,
      vars: UpdateTransferVars,
    ): Promise<unknown> | undefined => {
      const reread = invalidateAfterTransfer(queryClient);
      const { amountSent, amountReceived, occurredAt } = vars.input;
      return (amountSent ?? amountReceived ?? occurredAt) === undefined ? undefined : reread;
    },
  });

  queryClient.setMutationDefaults(DELETE_TRANSFER_KEY, {
    ...PARKED_OFFLINE,
    scope: JOURNAL_SCOPE,
    mutationFn: ({ ownerId, id, edit }: DeleteTransferVars): Promise<void> => {
      assertOwner(ownerId, signedInId());
      return goneIsDone(() => sendDeletion(edit, (version) => apiAs(ownerId).remove(id, version)));
    },
    onMutate: async ({ id }: DeleteTransferVars): Promise<TransfersSnapshot> => {
      const ctx = await snapshot();
      patchTransfer(ctx, id, () => null);
      return ctx;
    },
    onError: (e: unknown, _vars: DeleteTransferVars, ctx: TransfersSnapshot | undefined) =>
      restore(e, ctx),
    onSettled: (): Promise<unknown> => invalidateAfterTransfer(queryClient),
  });
}
