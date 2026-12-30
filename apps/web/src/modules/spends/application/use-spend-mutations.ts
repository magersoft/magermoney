import { useMutation, useQueryClient, type QueryClient } from '@tanstack/vue-query';
import type { AccountDto, SpendDto, SpendSeen, UpdateSpendInput } from '@magermoney/contracts';
import { ACCOUNTS_KEY } from '@/modules/accounts';
import { BUDGETS_KEY } from '@/modules/budgets';
import { putInList } from '@/shared/api/answered';
import { ApiError } from '@/shared/api/client';
import { useDeletion } from '@/shared/api/deletion';
import { editOver, sendEdit, type EditStamp, type SeenRecord } from '@/shared/api/edits';
import { reread } from '@/shared/api/refreshed';
import { useApi } from '@/shared/api/use-api';
import { spendsApi } from '../infrastructure/spends-api';
import { SPENDS_KEY, dropSpend, putSpend } from './spend-lists';

/** The Account has another balance than the one the promise was worked out from. */
export const isBalanceChanged = (e: unknown): e is ApiError =>
  e instanceof ApiError && e.code === 'spend_balance_changed';

/** Nothing was written: the balance the refusal is about, for the next promise to be worked out from. */
function takeBalance(client: QueryClient, e: unknown): void {
  if (isBalanceChanged(e) && e.current) putInList(client, ACCOUNTS_KEY, e.current as AccountDto);
}

export function useUpdateSpend() {
  const api = spendsApi(useApi());
  const client = useQueryClient();
  const m = useMutation({
    mutationFn: ({
      id,
      input,
      seen,
      edit,
    }: {
      id: string;
      input: UpdateSpendInput;
      seen: SpendSeen | undefined;
      edit: EditStamp | undefined;
    }) =>
      sendEdit(edit, input, (mine, version) =>
        api.update(id, { ...mine, ...(seen && { seen }) }, version),
      ),
    onSuccess: (spend) => putSpend(client, spend),
    onError: (e) => takeBalance(client, e),
    /* What is left on the Account, and under both Budgets, the answer does not say. */
    onSettled: (spend, failure) =>
      reread(client, spend, failure, {
        answered: [SPENDS_KEY, BUDGETS_KEY],
        unknown: [ACCOUNTS_KEY],
      }),
  });
  return {
    /** `seen`: the balances the person was promised a result over; none for one taken from a balance. */
    update: (id: string, input: UpdateSpendInput, over: SeenRecord, seen: SpendSeen | undefined) =>
      m.mutateAsync({ id, input, seen, edit: editOver(`spends/${id}`, over, input) }),
  };
}

/** A Spend with the balances its deletion was promised over. */
export type SpendToDelete = SpendDto & { seen?: SpendSeen };

export function useDeleteSpend() {
  const api = spendsApi(useApi());
  const client = useQueryClient();
  return useDeletion<SpendToDelete>(
    (id, version, spend) =>
      api.remove(id, spend.seen, version).catch((e: unknown) => {
        takeBalance(client, e);
        throw e;
      }),
    { record: 'spends', drop: dropSpend, lists: [SPENDS_KEY, BUDGETS_KEY, ACCOUNTS_KEY] },
  );
}
