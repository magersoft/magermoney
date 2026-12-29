import type { QueryClient, QueryKey } from '@tanstack/vue-query';
import type {
  AccountDto,
  CreatedInflowDto,
  CreateInflowInput,
  IncomeSourceDto,
  InflowDto,
  UpdateInflowInput,
} from '@magermoney/contracts';
import { Decimal } from '@magermoney/domain';
import { ACCOUNTS_KEY, JOURNAL_SCOPE, shiftBalances } from '@/modules/accounts/offline';
import { invalidateWhenDrained } from '@/shared/api/write-queue';
import { incomeSourcesApi } from '../infrastructure/income-sources-api';
import { ApiError, sendAs, type ApiClient } from '@/shared/api/client';
import { sendDeletion, sendEdit, type EditStamp } from '@/shared/api/edits';
import {
  assertOwner,
  ForeignWriteError,
  goneIsDone,
  PARKED_OFFLINE,
} from '@/shared/api/offline-write';
import { pendingId, rememberSentId, sentIdOf, UnsentRowError } from '@/shared/api/pending-ids';
import { writtenBy, type Moves, type WrittenVars } from '@/shared/api/written';
import { inflowsApi } from '../infrastructure/inflows-api';
import { INCOME_SOURCES_KEY } from './use-income-sources';
import { invalidateAfterInflow } from './invalidate';
import { editedInflow, inflowShifts } from './optimistic-inflow';
import { INFLOWS_KEY, matchesInflowParams, type InflowParams } from './use-inflows';
import { todayIso } from '@/shared/dates/today';

/**
 * Salary lands while a person is on the metro. Recording an inflow therefore
 * survives a closed tab exactly like recording a balance: a stable key, and
 * defaults registered on the client, so a mutation restored from IndexedDB with
 * no screen behind it still knows what to send and what to patch.
 */
export const CREATE_INFLOW_KEY = ['inflows', 'create'] as const;

export interface CreateInflowVars extends WrittenVars {
  /** Who made the write; checked against the session before it is sent, never part of the body. */
  ownerId: string | null;
  input: CreateInflowInput;
  /**
   * One per intent, made by the screen; the retries and the replay of a parked
   * write send this same key, so a POST whose answer was lost writes once.
   * Absent only on a write parked by a release that had no keys.
   */
  idempotencyKey?: string;
}
/**
 * Fixing a typo in that receipt, or taking it back, happens on the same metro
 * ride, so both survive a closed tab as well — and both may name a receipt
 * that is itself still parked (see `shared/api/pending-ids.ts`).
 */
export const UPDATE_INFLOW_KEY = ['inflows', 'update'] as const;
export const DELETE_INFLOW_KEY = ['inflows', 'delete'] as const;

export interface UpdateInflowVars {
  /** Who made the write; checked against the session before it is sent, never part of the body. */
  ownerId: string | null;
  id: string;
  input: UpdateInflowInput;
  /** The Accounts whose balance the edit touches: the one it was credited to and the one it moves to. */
  accountIds: string[];
  /** What it was made over (ADR 0031). Absent on one parked by a release that knew no versions. */
  edit?: EditStamp | undefined;
  /** What the inflow has on its Account after it. Absent on one parked by an earlier release. */
  moves?: Moves | undefined;
}
/** How an edit names its record, for the ones before and after it (`sendEdit`). */
export const inflowRecord = (id: string) => `inflows/${id}`;
export interface DeleteInflowVars {
  undoPayday?: CreatedInflowDto['undoPayday'];
  sourceId?: string;
  /** Who made the write; checked against the session before it is sent, never part of the body. */
  ownerId: string | null;
  id: string;
  /** The Account it was credited to, if any. */
  accountIds: string[];
  /** Which version of it the person has decided about. Absent on one parked by an earlier release. */
  edit?: EditStamp | undefined;
}

export const PAYDAY_KEY = ['income-sources', 'payday'] as const;
export interface PaydayVars {
  ownerId: string | null;
  id: string;
  input: { paidThrough: string | null };
  edit: EditStamp | undefined;
}

export interface CreateInflowContext {
  beforeSource?: IncomeSourceDto | undefined;
  prevAccounts: AccountDto[] | undefined;
  prevInflows: [QueryKey, InflowDto[] | undefined][];
}

/** A note or a rate changes no balance, so nobody waits for the lists to be read again after it. */
const movesMoney = (input: UpdateInflowInput): boolean =>
  input.amount !== undefined ||
  input.accountId !== undefined ||
  input.creditedAmount !== undefined ||
  input.receivedOn !== undefined;

/** The filter a cached inflow list was fetched with, or `null` for anything under the key that is not a list. */
const listParams = (key: QueryKey): InflowParams | null => {
  const params = key[1];
  return params && typeof params === 'object' ? (params as InflowParams) : null;
};

/**
 * The row the lists show until the server answers. Never parsed against the
 * contract: it lives only in the cache. Its id is the create's pending id, so a
 * correction queued behind the create can name it (`shared/api/pending-ids.ts`).
 */
function optimisticInflow(
  queryClient: QueryClient,
  input: CreateInflowInput,
  idempotencyKey: string | undefined,
): InflowDto {
  const source = queryClient
    .getQueryData<IncomeSourceDto[]>(INCOME_SOURCES_KEY)
    ?.find((s) => s.id === input.incomeSourceId);
  return {
    id: idempotencyKey ? pendingId(idempotencyKey) : `optimistic-${Date.now()}`,
    incomeSourceId: input.incomeSourceId,
    amount: input.amount,
    currency: input.currency ?? source?.currency ?? '',
    receivedOn: input.receivedOn ?? todayIso(),
    realisedRateToUsd: input.realisedRateToUsd ?? null,
    accountId: input.accountId ?? null,
    creditedAmount: input.accountId ? (input.creditedAmount ?? input.amount) : null,
    realisedRate: null,
    note: input.note ?? null,
    // Which side of the last close it is on (`sideOfClose`): Home must not lose it for a missing one.
    createdAt: new Date().toISOString(),
  };
}

export function registerIncomeMutations(
  queryClient: QueryClient,
  client: ApiClient,
  signedInId: () => string | null = () => null,
): void {
  /** Each write goes only with a token issued to the account that made it. */
  const apiAs = (ownerId: string | null) => inflowsApi(sendAs(client, ownerId));

  /**
   * Every inflow list and the accounts, as they were before a write patched
   * them. A write on no account leaves the accounts be: a read of them stopped
   * here would not be asked for again.
   */
  const snapshot = async (onAccount: boolean): Promise<CreateInflowContext> => {
    await Promise.all([
      queryClient.cancelQueries({ queryKey: INFLOWS_KEY }),
      onAccount ? queryClient.cancelQueries({ queryKey: ACCOUNTS_KEY }) : undefined,
    ]);
    return {
      prevAccounts: onAccount ? queryClient.getQueryData<AccountDto[]>(ACCOUNTS_KEY) : undefined,
      // `['inflows', 'create']` and its siblings are mutation keys, not lists: only object params describe a list.
      prevInflows: queryClient
        .getQueriesData<InflowDto[]>({ queryKey: INFLOWS_KEY })
        .filter(([key]) => listParams(key) !== null),
    };
  };
  /*
   * A refused write puts the snapshot back. Two refusals are left to the
   * refetch in `onSettled` instead: a write that belongs to another account
   * (its snapshot is the previous person's money), and an edit of a receipt
   * whose create never reached the server (its snapshot still holds the row the
   * refused create had put there).
   */
  const restore = (e: unknown, ctx: CreateInflowContext | undefined): void => {
    if (!ctx || e instanceof ForeignWriteError || e instanceof UnsentRowError) return;
    if (ctx.prevAccounts) queryClient.setQueryData(ACCOUNTS_KEY, ctx.prevAccounts);
    for (const [key, list] of ctx.prevInflows) queryClient.setQueryData(key, list);
  };
  /**
   * Puts the receipt where it now belongs: replaced in the lists it still
   * matches, taken out of those it left, added to those it moved into — a new
   * date can move it to another month — and the credited balances moved by
   * what changed. `after` is `null` for a deleted receipt.
   */
  const patchReceipt = (
    ctx: CreateInflowContext,
    id: string,
    edit: (row: InflowDto) => InflowDto | null,
  ) => {
    const before = ctx.prevInflows.flatMap(([, list]) => list ?? []).find((r) => r.id === id);
    if (!before) return;
    const after = edit(before);
    for (const [key, list] of ctx.prevInflows) {
      const params = listParams(key);
      // A list that has not answered yet stays that way: an answer of one row would read as the whole list.
      if (!params || list === undefined) continue;
      const rows = list;
      const had = rows.some((r) => r.id === id);
      const belongs = after !== null && matchesInflowParams(after, params);
      if (had && belongs)
        queryClient.setQueryData(
          key,
          rows.map((r) => (r.id === id ? after : r)),
        );
      else if (had)
        queryClient.setQueryData(
          key,
          rows.filter((r) => r.id !== id),
        );
      else if (belongs) queryClient.setQueryData(key, [after, ...rows]);
    }
    const shifts = inflowShifts(before, after);
    if (shifts.length > 0)
      queryClient.setQueryData<AccountDto[]>(ACCOUNTS_KEY, (list) => shiftBalances(list, shifts));
  };

  // The pending choice also reaches Home after a restart without a connection.
  const mark = async (id: string, paidThrough: string | null) => {
    await queryClient.cancelQueries({ queryKey: INCOME_SOURCES_KEY });
    const before = queryClient
      .getQueryData<IncomeSourceDto[]>(INCOME_SOURCES_KEY)
      ?.find((s) => s.id === id);
    if (before)
      queryClient.setQueryData<IncomeSourceDto[]>(INCOME_SOURCES_KEY, (list) =>
        list?.map((s) => (s.id === id ? { ...s, paidThrough } : s)),
      );
    return before;
  };
  const undoMark = (e: unknown, before?: IncomeSourceDto) => {
    if (!before || e instanceof ForeignWriteError) return;
    queryClient.setQueryData<IncomeSourceDto[]>(INCOME_SOURCES_KEY, (list) =>
      list?.map((s) => (s.id === before.id && s.version === before.version ? before : s)),
    );
  };
  queryClient.setMutationDefaults(PAYDAY_KEY, {
    ...PARKED_OFFLINE,
    scope: JOURNAL_SCOPE,
    mutationFn: async ({ ownerId, id, input, edit }: PaydayVars) => {
      assertOwner(ownerId, signedInId());
      const api = incomeSourcesApi(sendAs(client, ownerId));
      const saved = await sendEdit(edit, input, (mine, version) => api.update(id, mine, version));
      if (saved.paidThrough === undefined)
        throw new ApiError(409, 'payday_changed', 'Payday not confirmed');
      return saved;
    },
    onMutate: async ({ id, input }: PaydayVars) => ({ before: await mark(id, input.paidThrough) }),
    onError: (
      e: unknown,
      _vars: PaydayVars,
      ctx: { before: IncomeSourceDto | undefined } | undefined,
    ) => undoMark(e, ctx?.before),
    onSettled: () => invalidateWhenDrained(queryClient, JOURNAL_SCOPE.id, [INCOME_SOURCES_KEY]),
  });

  queryClient.setMutationDefaults(CREATE_INFLOW_KEY, {
    ...PARKED_OFFLINE,
    scope: JOURNAL_SCOPE,
    mutationFn: (vars: CreateInflowVars, { meta }): Promise<CreatedInflowDto> => {
      const { ownerId, input, idempotencyKey } = vars;
      assertOwner(ownerId, signedInId());
      const written = writtenBy(queryClient, vars, meta);
      return apiAs(ownerId).create({ ...input, ...written }, idempotencyKey);
    },
    // An edit queued behind this create names the receipt by its pending id; from now on that id means this row.
    onSuccess: (dto: InflowDto, { idempotencyKey }: CreateInflowVars): void => {
      if (idempotencyKey) rememberSentId(queryClient, pendingId(idempotencyKey), dto.id);
    },
    // The receipt appears in every list whose window and source it falls into,
    // and a credited Account grows by what reached it — the credited amount
    // when currencies differ, the inflow amount otherwise. No float: the sum is
    // a Decimal and goes back into the cache as the string it came as.
    onMutate: async ({ input, idempotencyKey }: CreateInflowVars): Promise<CreateInflowContext> => {
      const { prevAccounts, prevInflows } = await snapshot(Boolean(input.accountId));
      const row = optimisticInflow(queryClient, input, idempotencyKey);
      for (const [key, list] of prevInflows) {
        const params = listParams(key);
        // A list that has not answered yet stays that way: an answer of one row would read as the whole list.
        if (!params || list === undefined || !matchesInflowParams(row, params)) continue;
        queryClient.setQueryData<InflowDto[]>(key, [row, ...list]);
      }
      if (input.accountId) {
        const credit = input.creditedAmount ?? input.amount;
        queryClient.setQueryData<AccountDto[]>(ACCOUNTS_KEY, (list) =>
          (list ?? []).map((a) =>
            a.id === input.accountId
              ? { ...a, balance: new Decimal(a.balance ?? '0').plus(credit).toFixed() }
              : a,
          ),
        );
      }
      const beforeSource = input.payday
        ? await mark(input.incomeSourceId, input.payday.date)
        : undefined;
      return { prevAccounts, prevInflows, beforeSource };
    },
    onError: (e: unknown, _vars: CreateInflowVars, ctx: CreateInflowContext | undefined) => {
      undoMark(e, ctx?.beforeSource);
      restore(e, ctx);
    },
    onSettled: (
      _d: InflowDto | undefined,
      _e: unknown,
      { input }: CreateInflowVars,
    ): Promise<unknown> =>
      invalidateAfterInflow(
        queryClient,
        input.accountId ? [input.accountId] : [],
        Boolean(input.payday),
      ),
  });

  queryClient.setMutationDefaults(UPDATE_INFLOW_KEY, {
    ...PARKED_OFFLINE,
    scope: JOURNAL_SCOPE,
    mutationFn: async ({ ownerId, id, input, edit }: UpdateInflowVars): Promise<InflowDto> => {
      assertOwner(ownerId, signedInId());
      const sent = sentIdOf(queryClient, id);
      return sendEdit(edit, input, (mine, version) => apiAs(ownerId).update(sent, mine, version));
    },
    onMutate: async ({ id, input, accountIds }: UpdateInflowVars): Promise<CreateInflowContext> => {
      const ctx = await snapshot(accountIds.length > 0);
      patchReceipt(ctx, id, (row) => editedInflow(row, input));
      return ctx;
    },
    onError: (e: unknown, _vars: UpdateInflowVars, ctx: CreateInflowContext | undefined) =>
      restore(e, ctx),
    onSettled: (_d: unknown, _e: unknown, vars: UpdateInflowVars): Promise<unknown> | undefined => {
      const reread = invalidateAfterInflow(queryClient, vars.accountIds);
      return movesMoney(vars.input) ? reread : undefined;
    },
  });

  queryClient.setMutationDefaults(DELETE_INFLOW_KEY, {
    ...PARKED_OFFLINE,
    scope: JOURNAL_SCOPE,
    mutationFn: ({ ownerId, id, edit, undoPayday }: DeleteInflowVars): Promise<void> => {
      assertOwner(ownerId, signedInId());
      const sent = sentIdOf(queryClient, id);
      return goneIsDone(() =>
        sendDeletion(edit, (version) => apiAs(ownerId).remove(sent, version, undoPayday)),
      );
    },
    onMutate: async ({
      id,
      accountIds,
      undoPayday,
      sourceId,
    }: DeleteInflowVars): Promise<CreateInflowContext> => {
      const ctx = await snapshot(accountIds.length > 0);
      patchReceipt(ctx, id, () => null);
      if (undoPayday && sourceId)
        ctx.beforeSource = await mark(
          sourceId,
          undoPayday.previous === 'none' ? null : undoPayday.previous,
        );
      return ctx;
    },
    onError: (e: unknown, _vars: DeleteInflowVars, ctx: CreateInflowContext | undefined) => {
      undoMark(e, ctx?.beforeSource);
      restore(e, ctx);
    },
    onSettled: (
      _d: unknown,
      _e: unknown,
      { accountIds, undoPayday }: DeleteInflowVars,
    ): Promise<unknown> => invalidateAfterInflow(queryClient, accountIds, Boolean(undoPayday)),
  });
}
