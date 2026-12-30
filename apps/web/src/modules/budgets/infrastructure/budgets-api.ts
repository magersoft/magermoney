import {
  BudgetDtoSchema,
  type BudgetDto,
  type BudgetInput,
  type UpdateBudgetInput,
} from '@magermoney/contracts';
import { listOf, parse, type ApiClient } from '@/shared/api/client';
import { deleteRecord, versionHeader } from '@/shared/api/edits';
import { idempotencyHeaders } from '@/shared/api/idempotency';

const list = listOf(BudgetDtoSchema);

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
  /** `spends`: how many of them, and what they come to, the person was told of (ADR 0040). */
  remove: (id: string, version?: string, { spends }: Partial<BudgetDto> = {}): Promise<void> =>
    deleteRecord(client, `/budgets/${id}`, BudgetDtoSchema, version, spends && { spends }),
});
