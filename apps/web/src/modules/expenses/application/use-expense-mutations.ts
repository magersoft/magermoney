import { useMutation, useQueryClient, type QueryClient } from '@tanstack/vue-query';
import type { ExpenseCategoryDto, ExpenseInput, UpdateExpenseInput } from '@magermoney/contracts';
import { dropFromList, putInList } from '@/shared/api/answered';
import { useDeletion } from '@/shared/api/deletion';
import { editOver, sendEdit, type EditStamp, type SeenRecord } from '@/shared/api/edits';
import { useIntent } from '@/shared/api/idempotency';
import { refreshed } from '@/shared/api/refreshed';
import { useApi } from '@/shared/api/use-api';
import { expensesApi } from '../infrastructure/expenses-api';
import { EXPENSE_CATEGORIES_KEY } from './use-expense-categories';
import { EXPENSES_KEY } from './use-expenses';

/** A save may have created a category on the fly, so both lists are refreshed. */
const refresh = (qc: QueryClient) => () => refreshed(qc, EXPENSES_KEY, EXPENSE_CATEGORIES_KEY);

export function useCreateExpense() {
  const api = expensesApi(useApi());
  const qc = useQueryClient();
  const m = useMutation({
    mutationFn: ({ input, idempotencyKey }: { input: ExpenseInput; idempotencyKey: string }) =>
      api.create(input, idempotencyKey),
    onSuccess: (expense) => putInList(qc, EXPENSES_KEY, expense),
    onSettled: refresh(qc),
  });
  /* A new category goes by its name until the list has it, and by its id from then on. */
  const intent = useIntent<ExpenseInput>('expense', ({ categoryId, categoryName, ...rest }) => {
    const listed = qc.getQueryData<ExpenseCategoryDto[]>(EXPENSE_CATEGORIES_KEY);
    const name = categoryName ?? listed?.find((c) => c.id === categoryId)?.name;
    return { ...rest, category: name?.trim().toLowerCase() ?? categoryId };
  });
  return {
    create: (typed: ExpenseInput) =>
      intent.send(typed, (idempotencyKey, input) => m.mutateAsync({ input, idempotencyKey })),
    isPending: m.isPending,
  };
}

export function useUpdateExpense() {
  const api = expensesApi(useApi());
  const qc = useQueryClient();
  const m = useMutation({
    mutationFn: ({
      id,
      input,
      edit,
    }: {
      id: string;
      input: UpdateExpenseInput;
      edit: EditStamp | undefined;
    }) => sendEdit(edit, input, (mine, version) => api.update(id, mine, version)),
    onSuccess: (expense) => putInList(qc, EXPENSES_KEY, expense),
    /* Only a category typed in can be new; else a save would wait for a list it does not change. */
    onSettled: (_answer, _error, { input }) =>
      input.categoryName === undefined ? refreshed(qc, EXPENSES_KEY) : refresh(qc)(),
  });
  return {
    update: (id: string, input: UpdateExpenseInput, seen: SeenRecord) =>
      m.mutateAsync({ id, input, edit: editOver(`expenses/${id}`, seen, input) }),
    isPending: m.isPending,
  };
}

export function useDeleteExpense() {
  return useDeletion(expensesApi(useApi()).remove, {
    record: 'expenses',
    drop: (qc, id) => dropFromList(qc, EXPENSES_KEY, id),
    lists: [EXPENSES_KEY, EXPENSE_CATEGORIES_KEY],
  });
}
