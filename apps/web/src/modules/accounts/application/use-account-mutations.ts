import { useMutation, useQueryClient } from '@tanstack/vue-query';
import type { AccountDto, CreateAccountInput, UpdateAccountInput } from '@magermoney/contracts';
import { dropFromList, putInList } from '@/shared/api/answered';
import { useDeletion } from '@/shared/api/deletion';
import { editOver, sendEdit, type EditStamp, type SeenRecord } from '@/shared/api/edits';
import { useIntent } from '@/shared/api/idempotency';
import { pendingUnlessParked, settledOrParked } from '@/shared/api/offline-write';
import { reread } from '@/shared/api/refreshed';
import { useApi, useOwnerId } from '@/shared/api/use-api';
import { accountsApi } from '../infrastructure/accounts-api';
import { ACCOUNTS_KEY } from './use-accounts';
import {
  accountRecord,
  registerAccountMutations,
  UPDATE_ACCOUNT_KEY,
  type UpdateAccountVars,
} from './mutation-defaults';

/** As the server lists them. */
const byPlaceThenName = (a: AccountDto, b: AccountDto) =>
  a.sortOrder - b.sortOrder || a.name.localeCompare(b.name);

export function useCreateAccount() {
  const api = accountsApi(useApi());
  const qc = useQueryClient();
  const m = useMutation({
    mutationFn: ({
      input,
      idempotencyKey,
    }: {
      input: CreateAccountInput;
      idempotencyKey: string;
    }) => api.create(input, idempotencyKey),
    onSuccess: (account) => putInList(qc, ACCOUNTS_KEY, account, byPlaceThenName),
    onSettled: (account, failure) =>
      reread(qc, account, failure, { answered: [ACCOUNTS_KEY], order: byPlaceThenName }),
  });
  const intent = useIntent<CreateAccountInput>('account');
  return {
    create: (typed: CreateAccountInput) =>
      intent.send(typed, (idempotencyKey, input) => m.mutateAsync({ input, idempotencyKey })),
    isPending: m.isPending,
  };
}

/**
 * Editing an account, including the colour of its card and the star that puts
 * it on Home. What the mutation does lives in the client's defaults
 * (`mutation-defaults.ts`), so an edit made with no connection is parked on the
 * device and goes out by itself — a restored mutation has no component, and its
 * function and optimistic patch cannot live in this composable alone.
 */
export function useUpdateAccount() {
  const qc = useQueryClient();
  const ownerId = useOwnerId();
  registerAccountMutations(qc, useApi(), ownerId);
  const m = useMutation<AccountDto, Error, UpdateAccountVars>({ mutationKey: UPDATE_ACCOUNT_KEY });
  return {
    /** Resolves `'parked'` when the edit is waiting for a connection, so the screen can say so and move on. */
    update: (id: string, input: UpdateAccountInput, seen: SeenRecord) =>
      settledOrParked(
        m.mutateAsync({
          ownerId: ownerId(),
          id,
          input,
          edit: editOver(accountRecord(id), seen, input),
        }),
        m,
      ),
    /* A parked edit is not pending on anything the person should wait for. */
    isPending: pendingUnlessParked(m),
  };
}

/** The switch sends no body; this is what it asks for, by the field of the record. */
const archivedAs = (archived: boolean) => ({ archivedAt: archived ? 'now' : null });

export function useArchiveAccount() {
  const api = accountsApi(useApi());
  const qc = useQueryClient();
  const m = useMutation({
    mutationFn: ({ id, archived, edit }: { id: string; archived: boolean; edit?: EditStamp }) =>
      sendEdit(edit, archivedAs(archived), (_mine, version) => api.archive(id, archived, version)),
    onSuccess: (account) => putInList(qc, ACCOUNTS_KEY, account),
    onSettled: (account, failure) => reread(qc, account, failure, { answered: [ACCOUNTS_KEY] }),
  });
  return {
    setArchived: (account: AccountDto, archived: boolean) => {
      const { id } = account;
      return m.mutateAsync({
        id,
        archived,
        edit: editOver(accountRecord(id), account, archivedAs(archived)),
      });
    },
    isPending: m.isPending,
  };
}

export function useDeleteAccount() {
  return useDeletion(accountsApi(useApi()).remove, {
    record: 'accounts',
    drop: (qc, id) => dropFromList(qc, ACCOUNTS_KEY, id),
    lists: [ACCOUNTS_KEY],
  });
}
