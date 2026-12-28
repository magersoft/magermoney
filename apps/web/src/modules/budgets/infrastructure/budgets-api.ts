import {
  BudgetDtoSchema,
  type BudgetDto,
  type BudgetInput,
  type UpdateBudgetInput,
} from '@magermoney/contracts';
import { listOf, parse, type ApiClient } from '@/shared/api/client';
import { versionHeader } from '@/shared/api/edits';
import { idempotencyHeaders } from '@/shared/api/idempotency';

const list = listOf(BudgetDtoSchema);
const noContent = { safeParse: () => ({ success: true as const, data: undefined }) };

export const budgetsApi = (client: ApiClient) => ({
  list: async (): Promise<BudgetDto[]> =>
    parse(await client.fetch('/budgets', { method: 'GET' }), list),
  create: async (input: BudgetInput, idempotencyKey?: string): Promise<BudgetDto> =>
    parse(
      await client.fetch('/budgets', {
        method: 'POST',
        headers: idempotencyHeaders(idempotencyKey),
        body: JSON.stringify(input),
      }),
      BudgetDtoSchema,
    ),
  update: async (id: string, input: UpdateBudgetInput, version?: string): Promise<BudgetDto> =>
    parse(
      await client.fetch(`/budgets/${id}`, {
        method: 'PATCH',
        headers: versionHeader(version),
        body: JSON.stringify(input),
      }),
      BudgetDtoSchema,
    ),
  remove: async (id: string): Promise<void> =>
    parse(await client.fetch(`/budgets/${id}`, { method: 'DELETE' }), noContent),
});
