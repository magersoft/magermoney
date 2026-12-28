import {
  AssetDtoSchema,
  ValuationDtoSchema,
  type AssetDto,
  type AssetInput,
  type UpdateAssetInput,
  type UpdateValuationInput,
  type ValuationDto,
  type ValuationInput,
} from '@magermoney/contracts';
import { listOf, parse, type ApiClient } from '@/shared/api/client';
import { versionHeader } from '@/shared/api/edits';
import { idempotencyHeaders } from '@/shared/api/idempotency';

const assets = listOf(AssetDtoSchema);
const valuations = listOf(ValuationDtoSchema);
const noContent = { safeParse: () => ({ success: true as const, data: undefined }) };

export const assetsApi = (client: ApiClient) => ({
  list: async (): Promise<AssetDto[]> =>
    parse(await client.fetch('/assets', { method: 'GET' }), assets),
  create: async (input: AssetInput, idempotencyKey?: string): Promise<AssetDto> =>
    parse(
      await client.fetch('/assets', {
        method: 'POST',
        headers: idempotencyHeaders(idempotencyKey),
        body: JSON.stringify(input),
      }),
      AssetDtoSchema,
    ),
  update: async (id: string, input: UpdateAssetInput, version?: string): Promise<AssetDto> =>
    parse(
      await client.fetch(`/assets/${id}`, {
        method: 'PATCH',
        headers: versionHeader(version),
        body: JSON.stringify(input),
      }),
      AssetDtoSchema,
    ),

  valuations: async (assetId: string): Promise<ValuationDto[]> =>
    parse(await client.fetch(`/assets/${assetId}/valuations`, { method: 'GET' }), valuations),
  addValuation: async (
    assetId: string,
    input: ValuationInput,
    idempotencyKey?: string,
  ): Promise<ValuationDto> =>
    parse(
      await client.fetch(`/assets/${assetId}/valuations`, {
        method: 'POST',
        headers: idempotencyHeaders(idempotencyKey),
        body: JSON.stringify(input),
      }),
      ValuationDtoSchema,
    ),
  updateValuation: async (
    id: string,
    input: UpdateValuationInput,
    version?: string,
  ): Promise<ValuationDto> =>
    parse(
      await client.fetch(`/valuations/${id}`, {
        method: 'PATCH',
        headers: versionHeader(version),
        body: JSON.stringify(input),
      }),
      ValuationDtoSchema,
    ),
  removeValuation: async (id: string): Promise<void> =>
    parse(await client.fetch(`/valuations/${id}`, { method: 'DELETE' }), noContent),
});
