import { useMutation, useQueryClient } from '@tanstack/vue-query';
import type {
  AssetDto,
  AssetInput,
  UpdateAssetInput,
  UpdateValuationInput,
  ValuationInput,
} from '@magermoney/contracts';
import { archiveInList, dropFromList, putInList } from '@/shared/api/answered';
import { useDeletion } from '@/shared/api/deletion';
import { editOver, sendEdit, type EditStamp, type SeenRecord } from '@/shared/api/edits';
import { useIntent } from '@/shared/api/idempotency';
import { reread, rereadAll } from '@/shared/api/refreshed';
import { useApi } from '@/shared/api/use-api';
import { assetsApi } from '../infrastructure/assets-api';
import { ASSETS_KEY, valuationsKey } from './use-assets';

/** As the server lists them. */
const byName = (a: AssetDto, b: AssetDto) => a.name.localeCompare(b.name);

export function useCreateAsset() {
  const api = assetsApi(useApi());
  const qc = useQueryClient();
  const m = useMutation({
    mutationFn: ({ input, idempotencyKey }: { input: AssetInput; idempotencyKey: string }) =>
      api.create(input, idempotencyKey),
    onSuccess: (asset) => putInList(qc, ASSETS_KEY, asset, byName),
    onSettled: (asset, failure) => reread(qc, asset, failure, { answered: [ASSETS_KEY] }),
  });
  const intent = useIntent<AssetInput>('asset');
  return {
    create: (typed: AssetInput) =>
      intent.send(typed, (idempotencyKey, input) => m.mutateAsync({ input, idempotencyKey })),
    isPending: m.isPending,
  };
}

export function useUpdateAsset() {
  const api = assetsApi(useApi());
  const qc = useQueryClient();
  const m = useMutation({
    mutationFn: ({
      id,
      input,
      edit,
    }: {
      id: string;
      input: UpdateAssetInput;
      edit: EditStamp | undefined;
    }) => sendEdit(edit, input, (mine, version) => api.update(id, mine, version)),
    onSuccess: (asset) => putInList(qc, ASSETS_KEY, asset, byName),
    onSettled: (asset, failure) => reread(qc, asset, failure, { answered: [ASSETS_KEY] }),
  });
  return {
    update: (id: string, input: UpdateAssetInput, seen: SeenRecord) =>
      m.mutateAsync({ id, input, edit: editOver(`assets/${id}`, seen, input) }),
    isPending: m.isPending,
  };
}

/**
 * What the screen calls deleting. The asset stays in the database with a stamp,
 * because its valuations hang off it and a real delete has no undo; every list
 * and total leaves it out from then on.
 */
export function useArchiveAsset() {
  const api = assetsApi(useApi());
  const { remove: archive, isPending } = useDeletion(
    (id, version) => api.update(id, { archivedAt: new Date().toISOString() }, version),
    {
      record: 'assets',
      drop: (qc, id) => archiveInList(qc, ASSETS_KEY, id),
      lists: [ASSETS_KEY],
    },
  );
  return { archive, isPending };
}

/**
 * A valuation changes what the asset is worth, so both the journal and the list
 * that reads its last row are stale afterwards. The answer is one row and says nothing
 * of what the asset is worth now, so both are waited for.
 */
function invalidateBoth(qc: ReturnType<typeof useQueryClient>, assetId: string) {
  return (answer: unknown, failure: unknown) =>
    rereadAll(qc, answer, failure, valuationsKey(assetId), ASSETS_KEY);
}

export function useAddValuation(assetId: string) {
  const api = assetsApi(useApi());
  const qc = useQueryClient();
  const m = useMutation({
    mutationFn: ({ input, idempotencyKey }: { input: ValuationInput; idempotencyKey: string }) =>
      api.addValuation(assetId, input, idempotencyKey),
    onSettled: invalidateBoth(qc, assetId),
  });
  const intent = useIntent<ValuationInput>(`valuation ${assetId}`);
  return {
    add: (typed: ValuationInput) =>
      intent.send(typed, (idempotencyKey, input) => m.mutateAsync({ input, idempotencyKey })),
    fresh: intent.fresh,
    isPending: m.isPending,
  };
}

export function useUpdateValuation(assetId: string) {
  const api = assetsApi(useApi());
  const qc = useQueryClient();
  const m = useMutation({
    mutationFn: ({
      id,
      input,
      edit,
    }: {
      id: string;
      input: UpdateValuationInput;
      edit: EditStamp | undefined;
    }) => sendEdit(edit, input, (mine, version) => api.updateValuation(id, mine, version)),
    onSettled: invalidateBoth(qc, assetId),
  });
  return {
    update: (id: string, input: UpdateValuationInput, seen: SeenRecord) =>
      m.mutateAsync({ id, input, edit: editOver(`valuations/${id}`, seen, input) }),
    isPending: m.isPending,
  };
}

export function useDeleteValuation(assetId: string) {
  const api = assetsApi(useApi());
  return useDeletion(api.removeValuation, {
    record: 'valuations',
    drop: (qc, id) => dropFromList(qc, valuationsKey(assetId), id),
    lists: [valuationsKey(assetId), ASSETS_KEY],
  });
}
