import {
  GoalDtoSchema,
  type GoalDto,
  type GoalInput,
  type UpdateGoalInput,
} from '@magermoney/contracts';
import { listOf, parse, type ApiClient } from '@/shared/api/client';
import { versionHeader } from '@/shared/api/edits';
import { idempotencyHeaders } from '@/shared/api/idempotency';

const list = listOf(GoalDtoSchema);

export const goalsApi = (client: ApiClient) => ({
  list: async (): Promise<GoalDto[]> =>
    parse(await client.fetch('/goals', { method: 'GET' }), list),
  create: async (input: GoalInput, idempotencyKey?: string): Promise<GoalDto> =>
    parse(
      await client.fetch('/goals', {
        method: 'POST',
        headers: idempotencyHeaders(idempotencyKey),
        body: JSON.stringify(input),
      }),
      GoalDtoSchema,
    ),
  update: async (id: string, input: UpdateGoalInput, version?: string): Promise<GoalDto> =>
    parse(
      await client.fetch(`/goals/${id}`, {
        method: 'PATCH',
        headers: versionHeader(version),
        body: JSON.stringify(input),
      }),
      GoalDtoSchema,
    ),
});
