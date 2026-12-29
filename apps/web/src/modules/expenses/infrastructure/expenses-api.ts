import {
  ExpenseCategoryDtoSchema,
  ExpenseDtoSchema,
  type ExpenseCategoryDto,
  type ExpenseCategoryInput,
  type UpdateExpenseCategoryInput,
  type MoveExpenses,
  type ExpenseDto,
  type ExpenseInput,
  type UpdateExpenseInput,
} from '@magermoney/contracts';
import { listOf, parse, type ApiClient } from '@/shared/api/client';
import { deleteRecord, versionHeader } from '@/shared/api/edits';
import { idempotencyHeaders } from '@/shared/api/idempotency';

const expenseList = listOf(ExpenseDtoSchema);
const categoryList = listOf(ExpenseCategoryDtoSchema);

export const expensesApi = (client: ApiClient) => ({
  list: async (): Promise<ExpenseDto[]> =>
    parse(await client.fetch('/expenses', { method: 'GET' }), expenseList),
  categories: async (): Promise<ExpenseCategoryDto[]> =>
    parse(await client.fetch('/expense-categories', { method: 'GET' }), categoryList),
  createCategory: async (input: ExpenseCategoryInput, key: string) =>
    parse(
      await client.fetch('/expense-categories', {
        method: 'POST',
        headers: idempotencyHeaders(key),
        body: JSON.stringify(input),
      }),
      ExpenseCategoryDtoSchema,
    ),
  editCategory: async (id: string, input: UpdateExpenseCategoryInput, version?: string) =>
    parse(
      await client.fetch('/expense-categories/' + id, {
        method: 'PATCH',
        headers: versionHeader(version),
        body: JSON.stringify(input),
      }),
      ExpenseCategoryDtoSchema,
    ),
  deleteCategory: (id: string, version?: string) =>
    deleteRecord(client, '/expense-categories/' + id, ExpenseCategoryDtoSchema, version),
  move: async (input: MoveExpenses, key: string) =>
    parse(
      await client.fetch('/expenses/move', {
        method: 'POST',
        headers: idempotencyHeaders(key),
        body: JSON.stringify(input),
      }),
      expenseList,
    ),
  create: async (input: ExpenseInput, idempotencyKey?: string): Promise<ExpenseDto> =>
    parse(
      await client.fetch('/expenses', {
        method: 'POST',
        headers: idempotencyHeaders(idempotencyKey),
        body: JSON.stringify(input),
      }),
      ExpenseDtoSchema,
    ),
  update: async (id: string, input: UpdateExpenseInput, version?: string): Promise<ExpenseDto> =>
    parse(
      await client.fetch(`/expenses/${id}`, {
        method: 'PATCH',
        headers: versionHeader(version),
        body: JSON.stringify(input),
      }),
      ExpenseDtoSchema,
    ),
  remove: (id: string, version?: string): Promise<void> =>
    deleteRecord(client, `/expenses/${id}`, ExpenseDtoSchema, version),
});
