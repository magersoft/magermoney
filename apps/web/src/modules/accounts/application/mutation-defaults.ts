import type { QueryClient } from '@tanstack/vue-query';
import type {
  AccountDto,
  BalanceEntryDto,
  RecordBalanceInput,
  UpdateAccountInput,
  UpdateBalanceInput,
} from '@magermoney/contracts';
import { ApiError, sendAs, type ApiClient } from '@/shared/api/client';
import { sendDeletion, sendEdit, type EditStamp } from '@/shared/api/edits';
import {
  assertOwner,
  ForeignWriteError,
  goneIsDone,
  PARKED_OFFLINE,
} from '@/shared/api/offline-write';
import { pendingId, rememberSentId } from '@/shared/api/pending-ids';
import { reread } from '@/shared/api/refreshed';
import { invalidateWhenDrained } from '@/shared/api/write-queue';
import { writtenBy, type WrittenVars } from '@/shared/api/written';
import { accountsApi } from '../infrastructure/accounts-api';
import { editedJournal, standingOf } from './optimistic-balances';
import { ACCOUNTS_KEY, balancesKey } from './use-accounts';

/**
 * Recording a balance is the one thing that must survive a closed tab: it is
 * what a person does on a plane, in a lift, in a shop with no signal. A stable
 * mutation key plus defaults registered on the client is what lets a paused
 * mutation be restored from IndexedDB and replayed — a restored mutation has no
 * component, so its function and its optimistic patch cannot live in the
 * composable alone.
 */
export const RECORD_BALANCE_KEY = ['accounts', 'record-balance'] as const;

/**
 * The queue every write to an Account's journal goes through, whichever module
 * makes it: a balance recorded, edited or deleted, a Transfer and an Inflow
 * created, edited or deleted. Each of them adds, changes or removes a Balance
 * entry, and which entry is the newest decides what may change next — so they
 * reach the server one at a time, in the order they were made, both live and
 * when a whole queue parked offline is replayed. A write in the queue waits for
 * the one ahead of it; an edit of a row created offline cannot overtake its create.
 *
 * The id is persisted with every parked write: it must never change.
 */
export const JOURNAL_SCOPE = { id: 'journal' } as const;

/** Correcting the newest entry survives a closed tab like recording one does. */
export const EDIT_BALANCE_KEY = ['accounts', 'edit-balance'] as const;
/** And so does taking it back. */
export const DELETE_BALANCE_KEY = ['accounts', 'delete-balance'] as const;

export interface EditBalanceVars {
  /** Who made the write; checked against the session before it is sent, never part of the body. */
  ownerId: string | null;
  accountId: string;
  entryId: string;
  input: UpdateBalanceInput;
  /** What it was made over (ADR 0031). Absent on one parked by a release that knew no versions. */
  edit?: EditStamp | undefined;
}
export interface DeleteBalanceVars {
  /** Who made the write; checked against the session before it is sent, never part of the body. */
  ownerId: string | null;
  accountId: string;
  entryId: string;
  /** Which version of it the person has decided about. Absent on one parked by an earlier release. */
  edit?: EditStamp | undefined;
}

/**
 * Editing an account has to survive a closed tab for the same reason: most of
 * what this mutation carries — the colour of a card, the star that puts it on
 * Home, a corrected name — is changed while looking at the account, and none of
 * it is worth losing because the lift had no signal. Unlike a balance, an edit
 * is safe to replay: it sets fields rather than adding a row.
 */
export const UPDATE_ACCOUNT_KEY = ['accounts', 'update'] as const;

export interface UpdateAccountVars {
  ownerId: string | null;
  id: string;
  input: UpdateAccountInput;
  /** What it was made over; as with a balance. */
  edit?: EditStamp | undefined;
}

/** How an edit names its record, for the ones before and after it (`sendEdit`). */
export const accountRecord = (id: string) => `accounts/${id}`;
export const balanceRecord = (id: string) => `balances/${id}`;
export interface AccountsSnapshot {
  prev: AccountDto[] | undefined;
}

export interface RecordBalanceVars extends WrittenVars {
  /** Who made the write; checked against the session before it is sent, never part of the body. */
  ownerId: string | null;
  id: string;
  input: RecordBalanceInput;
  /**
   * One per intent, made by the screen; the retries and the replay of a parked
   * write send this same key, so a POST whose answer was lost writes once.
   * Absent only on a write parked by a release that had no keys.
   */
  idempotencyKey?: string;
}
export interface RecordBalanceContext {
  prev: AccountDto[] | undefined;
}
export interface JournalSnapshot {
  accounts: AccountDto[] | undefined;
  journal: BalanceEntryDto[] | undefined;
}

/**
 * Registers what a `recordBalance` mutation does, optimistic patch included, on
 * the given client. Called by the composition root at start-up (so a restored
 * mutation can replay before any screen is open) and again by the composable
 * (so a test mounting a bare client behaves the same way); registering twice is
 * the same registration.
 */
export function registerAccountMutations(
  queryClient: QueryClient,
  client: ApiClient,
  signedInId: () => string | null = () => null,
): void {
  /** Each write goes only with a token issued to the account that made it. */
  const apiAs = (ownerId: string | null) => accountsApi(sendAs(client, ownerId));

  queryClient.setMutationDefaults(UPDATE_ACCOUNT_KEY, {
    ...PARKED_OFFLINE,
    mutationFn: async ({ ownerId, id, input, edit }: UpdateAccountVars): Promise<AccountDto> => {
      assertOwner(ownerId, signedInId());
      const saved = await sendEdit(edit, input, (mine, version) =>
        apiAs(ownerId).update(id, mine, version),
      );
      if (input.goalIds && !saved.goalIds)
        throw new ApiError(409, 'unsupported_goal_links', 'The server did not confirm the links');
      return saved;
    },
    /*
     * The edit shows on every card at once — the list, the strip, the account's
     * own screen all read this one list — and stays shown while the PATCH is on
     * its way, or parked. Merged into the cached account rather than replacing
     * it, because the input is a patch: the fields it leaves out keep their
     * values, exactly as the API will decide them.
     */
    onMutate: async ({ id, input }: UpdateAccountVars): Promise<AccountsSnapshot> => {
      await queryClient.cancelQueries({ queryKey: ACCOUNTS_KEY });
      const prev = queryClient.getQueryData<AccountDto[]>(ACCOUNTS_KEY);
      queryClient.setQueryData<AccountDto[]>(ACCOUNTS_KEY, (list) =>
        (list ?? []).map((a) => (a.id === id ? { ...a, ...input } : a)),
      );
      return { prev };
    },
    onError: (_e: unknown, _vars: UpdateAccountVars, ctx: AccountsSnapshot | undefined): void => {
      if (ctx?.prev) queryClient.setQueryData(ACCOUNTS_KEY, ctx.prev);
    },
    onSuccess: (dto: AccountDto): void => {
      queryClient.setQueryData<AccountDto[]>(ACCOUNTS_KEY, (list) =>
        (list ?? []).map((a) => (a.id === dto.id ? dto : a)),
      );
    },
    onSettled: (saved: AccountDto | undefined, failure: unknown): Promise<void> =>
      reread(queryClient, saved, failure, { answered: [ACCOUNTS_KEY] }),
  });

  /** Everything a write to this account's journal changes, refetched once the queue has drained. */
  const settleJournal = (accountId: string): Promise<unknown> =>
    invalidateWhenDrained(queryClient, JOURNAL_SCOPE.id, [ACCOUNTS_KEY, balancesKey(accountId)]);

  /** The account list and this account's journal, as they were before a write patched them. */
  const snapshotJournal = async (accountId: string): Promise<JournalSnapshot> => {
    await queryClient.cancelQueries({ queryKey: ACCOUNTS_KEY });
    return {
      accounts: queryClient.getQueryData<AccountDto[]>(ACCOUNTS_KEY),
      journal: queryClient.getQueryData<BalanceEntryDto[]>(balancesKey(accountId)),
    };
  };
  /*
   * A refused write puts both back. Not one that belongs to another account:
   * its snapshot is the previous person's money, and the refetch in
   * `onSettled` undoes the patch instead.
   */
  const restoreJournal = (
    e: unknown,
    accountId: string,
    ctx: JournalSnapshot | undefined,
  ): void => {
    if (!ctx || e instanceof ForeignWriteError) return;
    if (ctx.accounts) queryClient.setQueryData(ACCOUNTS_KEY, ctx.accounts);
    if (ctx.journal) queryClient.setQueryData(balancesKey(accountId), ctx.journal);
  };

  queryClient.setMutationDefaults(EDIT_BALANCE_KEY, {
    ...PARKED_OFFLINE,
    scope: JOURNAL_SCOPE,
    mutationFn: async ({
      ownerId,
      entryId,
      input,
      edit,
    }: EditBalanceVars): Promise<BalanceEntryDto> => {
      assertOwner(ownerId, signedInId());
      return sendEdit(edit, input, (mine, version) =>
        apiAs(ownerId).editBalance(entryId, mine, version),
      );
    },
    /*
     * The corrected number shows in the journal and, since only the newest
     * entry can be corrected, on the account too. With the journal not cached
     * the account is patched anyway: the server refuses an older entry, and the
     * rollback takes the patch back.
     */
    onMutate: async ({ accountId, entryId, input }: EditBalanceVars): Promise<JournalSnapshot> => {
      const prev = await snapshotJournal(accountId);
      if (prev.journal)
        queryClient.setQueryData(
          balancesKey(accountId),
          editedJournal(prev.journal, entryId, input),
        );
      if (!prev.journal || prev.journal[0]?.id === entryId)
        queryClient.setQueryData<AccountDto[]>(ACCOUNTS_KEY, (list) =>
          (list ?? []).map((a) =>
            a.id === accountId
              ? {
                  ...a,
                  balance: input.amount ?? a.balance,
                  balanceRecordedAt: input.recordedAt ?? a.balanceRecordedAt,
                  balanceDeclaredAt: input.recordedAt ?? a.balanceDeclaredAt,
                }
              : a,
          ),
        );
      return prev;
    },
    onError: (e: unknown, { accountId }: EditBalanceVars, ctx: JournalSnapshot | undefined) =>
      restoreJournal(e, accountId, ctx),
    onSettled: (_d: unknown, _e: unknown, { accountId }: EditBalanceVars): Promise<unknown> =>
      settleJournal(accountId),
  });

  queryClient.setMutationDefaults(DELETE_BALANCE_KEY, {
    ...PARKED_OFFLINE,
    scope: JOURNAL_SCOPE,
    mutationFn: ({ ownerId, entryId, edit }: DeleteBalanceVars): Promise<void> => {
      assertOwner(ownerId, signedInId());
      return goneIsDone(() =>
        sendDeletion(edit, (version) => apiAs(ownerId).deleteBalance(entryId, version)),
      );
    },
    /*
     * The entry leaves the journal, and the account falls back to the entry
     * before it — or to no balance at all. Without the journal in the cache
     * there is no knowing what came before, so the account waits for the refetch.
     */
    onMutate: async ({ accountId, entryId }: DeleteBalanceVars): Promise<JournalSnapshot> => {
      const prev = await snapshotJournal(accountId);
      if (prev.journal) {
        const rest = prev.journal.filter((e) => e.id !== entryId);
        queryClient.setQueryData(balancesKey(accountId), rest);
        if (prev.journal[0]?.id === entryId)
          queryClient.setQueryData<AccountDto[]>(ACCOUNTS_KEY, (list) =>
            (list ?? []).map((a) => (a.id === accountId ? standingOf(a, rest) : a)),
          );
      }
      return prev;
    },
    onError: (e: unknown, { accountId }: DeleteBalanceVars, ctx: JournalSnapshot | undefined) =>
      restoreJournal(e, accountId, ctx),
    onSettled: (_d: unknown, _e: unknown, { accountId }: DeleteBalanceVars): Promise<unknown> =>
      settleJournal(accountId),
  });

  queryClient.setMutationDefaults(RECORD_BALANCE_KEY, {
    ...PARKED_OFFLINE,
    scope: JOURNAL_SCOPE,
    // The owner id travels with the mutation, not in the request: it decides
    // whether the write may be sent at all, and the API knows the user from the token.
    mutationFn: (vars: RecordBalanceVars, { meta }): Promise<BalanceEntryDto> => {
      const { ownerId, id, input, idempotencyKey } = vars;
      assertOwner(ownerId, signedInId());
      const written = writtenBy(queryClient, vars, meta);
      return apiAs(ownerId).recordBalance(id, { ...input, ...written }, idempotencyKey);
    },
    // A Spend queued behind this balance refers to the entry this press made.
    // Keep both stamps in the cross-tab pending map before retiring the write.
    onSuccess: (entry: BalanceEntryDto, { idempotencyKey, ownerId }: RecordBalanceVars) => {
      if (!idempotencyKey || !entry.version || signedInId() !== ownerId) return;
      const pending = pendingId(idempotencyKey);
      rememberSentId(queryClient, pending, entry.id);
      rememberSentId(queryClient, pending + '-version', entry.version);
    },
    // The new number is shown before the POST answers and taken back if it
    // fails. A backdated entry does not touch the shown balance: the server
    // decides what is current, and the refetch after settle agrees with it.
    onMutate: async ({ id, input }: RecordBalanceVars): Promise<RecordBalanceContext> => {
      await queryClient.cancelQueries({ queryKey: ACCOUNTS_KEY });
      const prev = queryClient.getQueryData<AccountDto[]>(ACCOUNTS_KEY);
      const recordedAt = input.recordedAt ?? new Date().toISOString();
      queryClient.setQueryData<AccountDto[]>(ACCOUNTS_KEY, (list) =>
        (list ?? []).map((a) =>
          a.id === id && (a.balanceRecordedAt === null || recordedAt >= a.balanceRecordedAt)
            ? {
                ...a,
                balance: input.amount,
                balanceRecordedAt: recordedAt,
                balanceDeclaredAt: recordedAt,
                ...(a.firstBalance === null
                  ? { firstBalance: { amount: input.amount, createdAt: new Date().toISOString() } }
                  : {}),
              }
            : a,
        ),
      );
      return { prev };
    },
    onError: (
      _e: unknown,
      _vars: RecordBalanceVars,
      ctx: RecordBalanceContext | undefined,
    ): void => {
      if (ctx?.prev) queryClient.setQueryData(ACCOUNTS_KEY, ctx.prev);
    },
    onSettled: (
      _data: BalanceEntryDto | undefined,
      _e: unknown,
      { id }: RecordBalanceVars,
    ): Promise<unknown> => settleJournal(id),
  });
}
