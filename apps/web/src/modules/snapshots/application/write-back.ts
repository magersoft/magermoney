import type { QueryClient } from '@tanstack/vue-query';
import type { SnapshotDto } from '@magermoney/contracts';
import { ApiError } from '@/shared/api/client';
import { SNAPSHOTS_KEY } from './use-snapshots';

/**
 * After the server answered a close or a retake. The month it returned goes
 * into the list at once, so the month screen the person lands on has it, and
 * the list is asked for again either way. A refusal says the list on the
 * device is stale — the month was closed on another device, or a newer one
 * was — so it is asked for again too. A request that never reached the
 * server changed nothing there.
 */
export function afterAnswer(qc: QueryClient) {
  return (dto: SnapshotDto | undefined, error: unknown) => {
    if (error && !(error instanceof ApiError)) return;
    if (dto)
      qc.setQueryData<SnapshotDto[]>(SNAPSHOTS_KEY, (old) =>
        [...(old ?? []).filter((s) => s.id !== dto.id && s.month !== dto.month), dto].sort((a, b) =>
          a.month.localeCompare(b.month),
        ),
      );
    void qc.invalidateQueries({ queryKey: SNAPSHOTS_KEY });
  };
}
