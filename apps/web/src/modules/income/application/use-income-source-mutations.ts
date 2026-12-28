import { useMutation, useQueryClient } from '@tanstack/vue-query';
import type { IncomeSourceInput, UpdateIncomeSourceInput } from '@magermoney/contracts';
import { dropFromList, putInList } from '@/shared/api/answered';
import { useDeletion } from '@/shared/api/deletion';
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
    mutationFn: ({ id, input }: { id: string; input: UpdateIncomeSourceInput }) =>
      api.update(id, input),
    onSuccess: (source) => putInList(qc, INCOME_SOURCES_KEY, source),
    onSettled: () => refreshed(qc, INCOME_SOURCES_KEY),
  });
  return {
    update: (id: string, input: UpdateIncomeSourceInput) => m.mutateAsync({ id, input }),
    isPending: m.isPending,
  };
}

export function useDeleteIncomeSource() {
  const api = incomeSourcesApi(useApi());
  return useDeletion(api.remove, {
    drop: (qc, id) => dropFromList(qc, INCOME_SOURCES_KEY, id),
    lists: [INCOME_SOURCES_KEY],
  });
}
