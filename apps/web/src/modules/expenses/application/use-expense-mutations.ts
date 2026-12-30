import { useMutation, useQueryClient, type QueryClient } from '@tanstack/vue-query';
import type {
  ExpenseCategoryDto,
  ExpenseDto,
  ExpenseInput,
  UpdateExpenseInput,
} from '@magermoney/contracts';
import { dropFromList, putInList } from '@/shared/api/answered';
import { useDeletion } from '@/shared/api/deletion';
import { editOver, sendEdit, type EditStamp, type SeenRecord } from '@/shared/api/edits';
import { useIntent } from '@/shared/api/idempotency';
import { reread } from '@/shared/api/refreshed';
import { useApi } from '@/shared/api/use-api';
import { expensesApi } from '../infrastructure/expenses-api';
import { EXPENSE_CATEGORIES_KEY } from './use-expense-categories';
import { EXPENSES_KEY } from './use-expenses';

/**
 * Only a category typed in can be new, and the answer has no more than its id: without
 * the list of them the expense would stand in no group, so that one is waited for. After
 * a refusal it is read whatever was sent: the category picked may be there no more.
 */
const settle = (
  qc: QueryClient,
  expense: ExpenseDto | undefined,
  failure: unknown,
  { categoryName }: { categoryName?: string },
) =>
  reread(qc, expense, failure, {
    answered: [EXPENSES_KEY],
    unknown: failure || categoryName !== undefined ? [EXPENSE_CATEGORIES_KEY] : [],
  });

export function useCreateExpense() {
  const api = expensesApi(useApi());
  const qc = useQueryClient();
  const m = useMutation({
    mutationFn: ({ input, idempotencyKey }: { input: ExpenseInput; idempotencyKey: string }) =>
      api.create(input, idempotencyKey),
    onSuccess: (expense) => putInList(qc, EXPENSES_KEY, expense),
    onSettled: (expense, failure, { input }) => settle(qc, expense, failure, input),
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
    onSettled: (expense, failure, { input }) => settle(qc, expense, failure, input),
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
