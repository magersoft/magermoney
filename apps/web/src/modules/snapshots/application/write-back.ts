import type { QueryClient } from '@tanstack/vue-query';
import type { SnapshotDto } from '@magermoney/contracts';
import { ApiError } from '@/shared/api/client';
import { readAgain, reread } from '@/shared/api/refreshed';
import { isReplayed } from '@/shared/api/replayed';
import { SNAPSHOTS_KEY } from './use-snapshots';

const byMonth = (a: SnapshotDto, b: SnapshotDto) => a.month.localeCompare(b.month);

/**
 * After the server answered a close or a retake. The month it returned goes
 * into the list at once, so the month screen the person lands on has it, and
 * the list is asked for again either way. A refusal says the list on the
 * device is stale — the month was closed on another device, or a newer one
 * was — so it is asked for again too. A request that never reached the
 * server changed nothing there. The answer to a repeated close may be older than
 * a retake: then the list is read before anything is shown.
 */
export function afterAnswer(qc: QueryClient) {
  return (dto: SnapshotDto | undefined, error: unknown): Promise<void> | undefined => {
    if (error && !(error instanceof ApiError)) return undefined;
    if (isReplayed(dto))
      return reread(qc, dto, error, { answered: [SNAPSHOTS_KEY], order: byMonth });
    if (dto)
      qc.setQueryData<SnapshotDto[]>(SNAPSHOTS_KEY, (old) =>
        [...(old ?? []).filter((s) => s.id !== dto.id && s.month !== dto.month), dto].sort(byMonth),
      );
    void readAgain(qc, SNAPSHOTS_KEY);
    return undefined;
  };
}
