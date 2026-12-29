import { useMutation, useQueryClient } from '@tanstack/vue-query';
import type { SnapshotDto } from '@magermoney/contracts';
import { editOver, sendEdit, type EditStamp } from '@/shared/api/edits';
import { useApi } from '@/shared/api/use-api';
import { todayIso } from '@/shared/dates/today';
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
    mutationFn: ({ id, comment, edit }: { id: string; comment: string; edit?: EditStamp }) =>
      sendEdit(edit, { comment }, (_mine, version) =>
        api.retake(id, { comment, closedOn: todayIso() }, version),
      ),
    onSettled: afterAnswer(qc),
  });
  return {
    /** `seen` is the month as the person looked at it when they pressed. */
    retake: (seen: SnapshotDto, comment: string) =>
      m.mutateAsync({
        id: seen.id,
        comment,
        edit: editOver(`snapshots/${seen.id}`, seen, { comment }),
      }),
    isPending: m.isPending,
    error: m.error,
    reset: m.reset,
  };
}
