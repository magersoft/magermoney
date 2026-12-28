import { useMutation, useQueryClient } from '@tanstack/vue-query';
import type { IncomeSourceInput, UpdateIncomeSourceInput } from '@magermoney/contracts';
import { dropFromList, putInList } from '@/shared/api/answered';
import { useDeletion } from '@/shared/api/deletion';
import { editOver, sendEdit, type EditStamp, type SeenRecord } from '@/shared/api/edits';
import { useIntent } from '@/shared/api/idempotency';
import { refreshed } from '@/shared/api/refreshed';
import { useApi } from '@/shared/api/use-api';
import { incomeSourcesApi } from '../infrastructure/income-sources-api';
import { INCOME_SOURCES_KEY } from './use-income-sources';

/**
 * Making a source primary clears the flag on the others server-side, so an
 * answer is patched into the list and the list is refetched anyway: the patch
 * is for the next frame, the refetch is for the truth.
 */
export function useCreateIncomeSource() {
  const api = incomeSourcesApi(useApi());
  const qc = useQueryClient();
  const m = useMutation({
    mutationFn: ({ input, idempotencyKey }: { input: IncomeSourceInput; idempotencyKey: string }) =>
      api.create(input, idempotencyKey),
    onSuccess: (source) => putInList(qc, INCOME_SOURCES_KEY, source),
    onSettled: () => refreshed(qc, INCOME_SOURCES_KEY),
  });
  const intent = useIntent<IncomeSourceInput>('income-source');
  return {
    create: (typed: IncomeSourceInput) =>
      intent.send(typed, (idempotencyKey, input) => m.mutateAsync({ input, idempotencyKey })),
    fresh: intent.fresh,
    isPending: m.isPending,
  };
}

export function useUpdateIncomeSource() {
  const api = incomeSourcesApi(useApi());
  const qc = useQueryClient();
  const m = useMutation({
    mutationFn: ({
      id,
      input,
      edit,
    }: {
      id: string;
      input: UpdateIncomeSourceInput;
      edit: EditStamp | undefined;
    }) => sendEdit(edit, input, (mine, version) => api.update(id, mine, version)),
    onSuccess: (source) => putInList(qc, INCOME_SOURCES_KEY, source),
    onSettled: () => refreshed(qc, INCOME_SOURCES_KEY),
  });
  return {
    update: (id: string, input: UpdateIncomeSourceInput, seen: SeenRecord) =>
      m.mutateAsync({ id, input, edit: editOver(`income-sources/${id}`, seen, input) }),
    isPending: m.isPending,
  };
}

export function useDeleteIncomeSource() {
  const api = incomeSourcesApi(useApi());
  return useDeletion(api.remove, {
    record: 'income-sources',
    drop: (qc, id) => dropFromList(qc, INCOME_SOURCES_KEY, id),
    lists: [INCOME_SOURCES_KEY],
  });
}
