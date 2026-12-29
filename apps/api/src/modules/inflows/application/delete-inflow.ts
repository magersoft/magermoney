import type { CreatedInflowDto } from '@magermoney/contracts';
import {
  invalidPayday,
  scheduledDay,
} from '../../income-sources/application/update-income-source.js';
import { err, ok, type Result } from 'neverthrow';
import { ConflictError, NotFoundError } from '../../../shared/errors/http.js';
import type { InflowDeps } from './create-inflow.js';
import { assertInflowLatest } from './credit.js';

export const deleteInflow =
  (deps: InflowDeps) =>
  (
    userId: string,
    id: string,
    undo?: CreatedInflowDto['undoPayday'],
  ): Promise<Result<void, NotFoundError | ConflictError>> =>
    deps.uow(async (repos) => {
      const existing = await repos.inflows.findById(userId, id);
      if (!existing) return err(new NotFoundError('inflow'));
      // Same lock order as creating an advance. A later source edit refuses
      // the entire undo before a single balance or receipt can change.
      if (undo) {
        await repos.edits.hold(userId, 'income-sources/' + existing.incomeSourceId);
        await repos.incomeSources.lockAll(userId);
      }
      if (existing.accountId) await repos.accounts.lock(userId, [existing.accountId]);
      const source =
        undo && (await repos.incomeSources.hold(userId, existing.incomeSourceId, true));
      const prior = undo?.previous === 'none' ? null : undo?.previous;
      if (undo && source && source.version !== undo.sourceVersion)
        return err(
          new ConflictError(
            'payday_undo_conflict',
            'The income source has changed since the receipt was recorded',
          ),
        );
      if (
        undo &&
        (!source ||
          !source.paidThrough ||
          (prior && (prior >= source.paidThrough || !scheduledDay(source, prior))))
      )
        return err(invalidPayday());
      if (existing.accountId !== null) {
        // Re-read once the lock is held: whatever was written in between is visible now.
        const current = await repos.inflows.findById(userId, id);
        if (!current) return err(new NotFoundError('inflow'));
        if (current.accountId !== null) {
          const latest = await assertInflowLatest(repos, userId, current);
          if (latest.isErr()) return err(latest.error);
          // The account's previous entry becomes its balance again.
          await repos.balances.deleteByInflow(userId, id);
        }
      }
      if (!(await repos.inflows.delete(userId, id))) return err(new NotFoundError('inflow'));
      if (source)
        await repos.incomeSources.update(userId, source.id, {
          ...source,
          paidThrough: prior ?? null,
        });
      return ok(undefined);
    });
