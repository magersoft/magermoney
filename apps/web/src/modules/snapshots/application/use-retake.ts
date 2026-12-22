import { useMutation, useQueryClient } from '@tanstack/vue-query';
import { useApi } from '@/shared/api/use-api';
import { snapshotsApi } from '../infrastructure/snapshots-api';
import { afterAnswer } from './write-back';

/**
 * Freezing the latest closed month again, with a comment saying why. Online
 * only, like the close (ADR 0012). It adds no row, so it carries no key
 * (ADR 0007): a repeat replaces the month once more, with whatever balances,
 * rates and plan the server holds at that moment.
 */
export function useRetake() {
  const api = snapshotsApi(useApi());
  const qc = useQueryClient();
  const m = useMutation({
    mutationFn: ({ id, comment }: { id: string; comment: string }) => api.retake(id, { comment }),
    onSettled: afterAnswer(qc),
  });
  return {
    retake: (id: string, comment: string) => m.mutateAsync({ id, comment }),
    isPending: m.isPending,
    error: m.error,
    reset: m.reset,
  };
}
