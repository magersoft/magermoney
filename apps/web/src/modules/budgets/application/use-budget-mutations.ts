import { useMutation, useQueryClient } from '@tanstack/vue-query';
import type { BudgetInput, UpdateBudgetInput } from '@magermoney/contracts';
import { dropFromList, putInList } from '@/shared/api/answered';
import { editOver, sendEdit, type EditStamp, type SeenRecord } from '@/shared/api/edits';
import { useIntent } from '@/shared/api/idempotency';
import { refreshed } from '@/shared/api/refreshed';
import { useApi } from '@/shared/api/use-api';
import { budgetsApi } from '../infrastructure/budgets-api';
import { BUDGETS_KEY } from './use-budgets';

export function useCreateBudget() {
  const api = budgetsApi(useApi());
  const qc = useQueryClient();
  const m = useMutation({
    mutationFn: ({ input, idempotencyKey }: { input: BudgetInput; idempotencyKey: string }) =>
      api.create(input, idempotencyKey),
    onSuccess: (budget) => putInList(qc, BUDGETS_KEY, budget),
    onSettled: () => refreshed(qc, BUDGETS_KEY),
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
    onSettled: () => refreshed(qc, BUDGETS_KEY),
  });
  return {
    update: (id: string, input: UpdateBudgetInput, seen: SeenRecord) =>
      m.mutateAsync({ id, input, edit: editOver(`budgets/${id}`, seen, input) }),
    isPending: m.isPending,
  };
}

export function useDeleteBudget() {
  const api = budgetsApi(useApi());
  const qc = useQueryClient();
  const m = useMutation({
    mutationFn: api.remove,
    onSuccess: (_answer, id) => dropFromList(qc, BUDGETS_KEY, id),
    onSettled: () => refreshed(qc, BUDGETS_KEY),
  });
  return { remove: (id: string) => m.mutateAsync(id), isPending: m.isPending };
}
