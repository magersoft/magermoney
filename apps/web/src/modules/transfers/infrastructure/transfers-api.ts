import {
  TransferDtoSchema,
  type CreateTransferInput,
  type TransferDto,
  type UpdateTransferInput,
} from '@magermoney/contracts';
import { listOf, parse, type ApiClient } from '@/shared/api/client';
import { deleteRecord, versionHeader } from '@/shared/api/edits';
import { idempotencyHeaders } from '@/shared/api/idempotency';
import { agedBody } from '@/shared/api/written';

const list = listOf(TransferDtoSchema);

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
        ...agedBody(input),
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
  remove: (id: string, version?: string): Promise<void> =>
    deleteRecord(client, `/transfers/${id}`, TransferDtoSchema, version),
});
