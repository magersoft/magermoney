import { err, ok, type Result } from 'neverthrow';
import { compareMonths, monthOf, parseMonthKey, type IsoDate } from '@magermoney/domain';
import type { RetakeInput, SnapshotDto } from '@magermoney/contracts';
import type { Repos } from '../../../app.js';
import { ConflictError, NotFoundError } from '../../../shared/errors/http.js';
import { toSnapshotDto } from './dto.js';
import { snapshotNotRetakeable } from './errors.js';
import { freezeMonth, type SnapshotDeps, type SnapshotFailure } from './freeze.js';
import type { SnapshotRow } from './snapshot-repository.js';

/** The person's Snapshot `id` if it can be retaken today: the latest, closed, and closed this month. */
async function retakeable(
  repos: Repos,
  userId: string,
  id: string,
  today: IsoDate,
): Promise<Result<SnapshotRow, NotFoundError | ConflictError>> {
  const taken = await repos.snapshots.list(userId);
  const target = taken.find((s) => s.id === id);
  if (!target) return err(new NotFoundError('snapshot'));
  const latest = taken[taken.length - 1]!;
  if (
    target.kind !== 'closed' ||
    target.id !== latest.id ||
    target.takenOn === null ||
    compareMonths(monthOf(target.takenOn), monthOf(today)) !== 0
  )
    return err(snapshotNotRetakeable());
  return ok(target);
}

/**
 * Freezes a closed month again, with today's balances, rates and plan, and
 * today as the day of the close (ADR 0019: retake, not reopen). Only the
 * latest Snapshot, only a closed one, and only while the month of its close
 * is still running: by the next month the figures it would freeze belong to
 * the month after it. It adds no row, so it takes no Idempotency-Key.
 */
export const retakeSnapshot =
  (deps: SnapshotDeps) =>
  async (
    userId: string,
    id: string,
    input: RetakeInput,
  ): Promise<Result<SnapshotDto, SnapshotFailure>> => {
    const today = deps.clock.today();
    // Every check runs before the first write: an `err` returned from a unit of work does not roll it back.
    return deps.uow(async (repos) => {
      const target = await retakeable(repos, userId, id, today);
      if (target.isErr()) return err(target.error);
      const frozen = await freezeMonth(deps.registry, repos, {
        userId,
        month: parseMonthKey(target.value.month)!,
        today,
        comment: input.comment,
      });
      if (frozen.isErr()) return err(frozen.error);
      // A close of the next month may have committed while this one waited on
      // the Account locks `freezeMonth` takes; asked again now, it is seen.
      const still = await retakeable(repos, userId, id, today);
      if (still.isErr()) return err(still.error);
      const row = await repos.snapshots.replaceClosed(userId, id, frozen.value);
      // Only a delete of the person's account takes a Snapshot away, and that ends the request too.
      return row ? ok(toSnapshotDto(row)) : err(new NotFoundError('snapshot'));
    });
  };
