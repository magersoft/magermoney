import { useMutation, useQueryClient, type QueryClient } from '@tanstack/vue-query';
import type { BudgetDto, BudgetInput, UpdateBudgetInput } from '@magermoney/contracts';
import { ACCOUNTS_KEY } from '@/modules/accounts';
import { dropFromList, putInList } from '@/shared/api/answered';
import { ApiError } from '@/shared/api/client';
import { useDeletion } from '@/shared/api/deletion';
import { editOver, sendEdit, type EditStamp, type SeenRecord } from '@/shared/api/edits';
import { useIntent } from '@/shared/api/idempotency';
import { reread } from '@/shared/api/refreshed';
import { useApi } from '@/shared/api/use-api';
import { budgetsApi } from '../infrastructure/budgets-api';
import { BUDGETS_KEY } from './use-budgets';

/**
 * It has other Spends than the person was told of, or it has some and another currency
 * was asked for. Nothing was written, and `current` is the Budget as it is by now.
 */
export const isOverSpends = (e: unknown): e is ApiError =>
  e instanceof ApiError && e.code === 'budget_has_spends';

function takeBudget(client: QueryClient, e: unknown): void {
  if (isOverSpends(e) && e.current) putInList(client, BUDGETS_KEY, e.current as BudgetDto);
}

export function useCreateBudget() {
  const api = budgetsApi(useApi());
  const qc = useQueryClient();
  const m = useMutation({
    mutationFn: ({ input, idempotencyKey }: { input: BudgetInput; idempotencyKey: string }) =>
      api.create(input, idempotencyKey),
    onSuccess: (budget) => putInList(qc, BUDGETS_KEY, budget),
    onSettled: (budget, failure) => reread(qc, budget, failure, { answered: [BUDGETS_KEY] }),
  });
  const intent = useIntent<BudgetInput>('budget');
  return {
    create: (typed: BudgetInput) =>
      intent.send(typed, (idempotencyKey, input) => m.mutateAsync({ input, idempotencyKey })),
    isPending: m.isPending,
  };
}

export function useUpdateBudget() {
  const api = budgetsApi(useApi());
  const qc = useQueryClient();
  const m = useMutation({
    mutationFn: ({
      id,
      input,
      edit,
    }: {
      id: string;
      input: UpdateBudgetInput;
      edit: EditStamp | undefined;
    }) => sendEdit(edit, input, (mine, version) => api.update(id, mine, version)),
    onSuccess: (budget) => putInList(qc, BUDGETS_KEY, budget),
    onError: (e) => takeBudget(qc, e),
    onSettled: (budget, failure) => reread(qc, budget, failure, { answered: [BUDGETS_KEY] }),
  });
  return {
    update: (id: string, input: UpdateBudgetInput, seen: SeenRecord) =>
      m.mutateAsync({ id, input, edit: editOver(`budgets/${id}`, seen, input) }),
    isPending: m.isPending,
  };
}

/** The Spends of a deleted Budget are left without one: their lists are read again with the accounts. */
export function useDeleteBudget() {
  const api = budgetsApi(useApi());
  const qc = useQueryClient();
  return useDeletion<BudgetDto>(
    (id, version, budget) =>
      api.remove(id, version, budget).catch((e: unknown) => {
        takeBudget(qc, e);
        throw e;
      }),
    {
      record: 'budgets',
      drop: (client, id) => dropFromList(client, BUDGETS_KEY, id),
      lists: [BUDGETS_KEY, ACCOUNTS_KEY],
    },
  );
}
