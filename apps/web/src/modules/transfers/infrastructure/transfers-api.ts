import {
  TransferDtoSchema,
  type CreateTransferInput,
  type TransferDto,
  type UpdateTransferInput,
} from '@magermoney/contracts';
import { listOf, parse, type ApiClient } from '@/shared/api/client';
import { versionHeader } from '@/shared/api/edits';
import { idempotencyHeaders } from '@/shared/api/idempotency';

const list = listOf(TransferDtoSchema);
const noContent = { safeParse: () => ({ success: true as const, data: undefined }) };

/** The newest ones, as many as the API gives at once: whoever needs a whole period checks that it reaches back that far. */
export const TRANSFERS_PAGE = 200;

export const transfersApi = (client: ApiClient) => ({
  list: async (accountId?: string): Promise<TransferDto[]> => {
    const q = new URLSearchParams({
      limit: String(TRANSFERS_PAGE),
      ...(accountId ? { accountId } : {}),
    });
    return parse(await client.fetch(`/transfers?${q}`, { method: 'GET' }), list);
  },
  create: async (input: CreateTransferInput, idempotencyKey?: string): Promise<TransferDto> =>
    parse(
      await client.fetch('/transfers', {
        method: 'POST',
        headers: idempotencyHeaders(idempotencyKey),
        body: JSON.stringify(input),
      }),
      TransferDtoSchema,
    ),
  update: async (id: string, input: UpdateTransferInput, version?: string): Promise<TransferDto> =>
    parse(
      await client.fetch(`/transfers/${id}`, {
        method: 'PATCH',
        headers: versionHeader(version),
        body: JSON.stringify(input),
      }),
      TransferDtoSchema,
    ),
  remove: async (id: string): Promise<void> =>
    parse(await client.fetch(`/transfers/${id}`, { method: 'DELETE' }), noContent),
});
