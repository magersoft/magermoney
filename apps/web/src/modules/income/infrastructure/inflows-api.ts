import {
  CreatedInflowSchema,
  InflowDtoSchema,
  LegacyIncomeSchema,
  type CreatedInflowDto,
  type CreateInflowInput,
  type InflowDto,
  type UpdateInflowInput,
} from '@magermoney/contracts';
import { listOf, parse, type ApiClient } from '@/shared/api/client';
import { deleteRecord, versionHeader } from '@/shared/api/edits';
import { idempotencyHeaders } from '@/shared/api/idempotency';
import { agedBody } from '@/shared/api/written';

const inflowList = listOf(InflowDtoSchema);
/** The API's largest page. A month of inflows is a handful of rows; a longer window — a source's whole history, every closed month — follows the cursor. */
export const INFLOWS_PAGE = 200;

export interface InflowListParams {
  from?: string | undefined;
  to?: string | undefined;
  sourceId?: string | undefined;
}

export const inflowsApi = (client: ApiClient) => ({
  legacy: async () =>
    parse(await client.fetch('/legacy-income', { method: 'GET' }), listOf(LegacyIncomeSchema)),
  /**
   * Every inflow the filters match, newest first. The API answers a page at a
   * time; a full page means there may be more, so the next one starts after
   * its last row. Stopping at the first page would drop the oldest receipts
   * without a word.
   */
  list: async (params: InflowListParams): Promise<InflowDto[]> => {
    const rows: InflowDto[] = [];
    for (let before: string | null = null; ;) {
      const q = new URLSearchParams({ limit: String(INFLOWS_PAGE) });
      if (params.from) q.set('from', params.from);
      if (params.to) q.set('to', params.to);
      if (params.sourceId) q.set('sourceId', params.sourceId);
      if (before) q.set('before', before);
      const page = await parse(await client.fetch(`/inflows?${q}`, { method: 'GET' }), inflowList);
      rows.push(...page);
      const last = page.at(-1);
      if (page.length < INFLOWS_PAGE || !last) return rows;
      before = `${last.receivedOn}|${last.id}`;
    }
  },
  create: async (input: CreateInflowInput, idempotencyKey?: string): Promise<CreatedInflowDto> =>
    parse(
      await client.fetch('/inflows', {
        method: 'POST',
        headers: idempotencyHeaders(idempotencyKey),
        ...agedBody(input),
      }),
      CreatedInflowSchema,
    ),
  update: async (id: string, input: UpdateInflowInput, version?: string): Promise<InflowDto> =>
    parse(
      await client.fetch(`/inflows/${id}`, {
        method: 'PATCH',
        headers: versionHeader(version),
        body: JSON.stringify(input),
      }),
      InflowDtoSchema,
    ),
  remove: (id: string, version?: string, undo?: CreatedInflowDto['undoPayday']): Promise<void> => {
    const query = undo ? '?' + new URLSearchParams(undo) : '';
    return deleteRecord(client, `/inflows/${id}${query}`, InflowDtoSchema, version);
  },
});
