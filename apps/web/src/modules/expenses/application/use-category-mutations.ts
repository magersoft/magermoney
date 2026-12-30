import { useMutation, useQueryClient } from '@tanstack/vue-query';
import type {
  ExpenseCategoryDto,
  ExpenseCategoryInput,
  MoveExpenses,
  UpdateExpenseCategoryInput,
} from '@magermoney/contracts';
import { dropFromList, putInList } from '@/shared/api/answered';
import { useDeletion } from '@/shared/api/deletion';
import { editOver, sendEdit } from '@/shared/api/edits';
import { newIdempotencyKey } from '@/shared/api/idempotency';
import { refreshed, rereadAll } from '@/shared/api/refreshed';
import { useApi } from '@/shared/api/use-api';
import { expensesApi } from '../infrastructure/expenses-api';
import { EXPENSE_CATEGORIES_KEY as categories } from './use-expense-categories';
import { EXPENSES_KEY } from './use-expenses';

/** A reorder sends one versioned edit per changed row. */
export class PartialOrderError extends Error {}

export function useCategoryMutations() {
  const api = expensesApi(useApi());
  const qc = useQueryClient();
  const refresh = () => refreshed(qc, categories);
  const create = useMutation({
    mutationFn: ({ input, key }: { input: ExpenseCategoryInput; key: string }) =>
      api.createCategory(input, key),
    onSuccess: (row) => putInList(qc, categories, row),
    onSettled: (row, failure) => rereadAll(qc, row, failure, categories),
  });
  const update = useMutation({
    mutationFn: ({
      seen,
      input,
    }: {
      seen: ExpenseCategoryDto;
      input: UpdateExpenseCategoryInput;
    }) =>
      sendEdit(editOver('expense-categories/' + seen.id, seen, input), input, (mine, version) =>
        api.editCategory(seen.id, mine, version),
      ),
    onSuccess: (row) => putInList(qc, categories, row),
  });
  const { remove } = useDeletion(api.deleteCategory, {
    record: 'expense-categories',
    drop: (client, id) => dropFromList(client, categories, id),
    lists: [categories, EXPENSES_KEY],
  });
  return {
    remove,
    create: (input: ExpenseCategoryInput) =>
      create.mutateAsync({ input, key: newIdempotencyKey() }),
    async edit(changes: { seen: ExpenseCategoryDto; input: UpdateExpenseCategoryInput }[]) {
      const results = await Promise.allSettled(changes.map((change) => update.mutateAsync(change)));
      await refresh();
      const failed = results.find((r) => r.status === 'rejected');
      if (!failed) return;
      if (results.some((r) => r.status === 'fulfilled'))
        throw new PartialOrderError('Partial category order', { cause: failed.reason });
      throw failed.reason;
    },
  };
}

export function useMoveExpenses() {
  const api = expensesApi(useApi());
  const qc = useQueryClient();
  const move = useMutation({
    mutationFn: ({ input, key }: { input: MoveExpenses; key: string }) => api.move(input, key),
    onSuccess: (rows) => {
      for (const row of rows) putInList(qc, EXPENSES_KEY, row);
    },
    onSettled: () => refreshed(qc, EXPENSES_KEY, categories),
  });
  return (input: MoveExpenses) => move.mutateAsync({ input, key: newIdempotencyKey() });
}
