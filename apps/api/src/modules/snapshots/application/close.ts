import { err, ok, type Result } from 'neverthrow';
import { closableMonth, monthKey, parseMonthKey } from '@magermoney/domain';
import type { CloseMonthInput, SnapshotDto } from '@magermoney/contracts';
import { ValidationError } from '../../../shared/errors/http.js';
import { personDay } from '../../../shared/person-day.js';
import { toSnapshotDto } from './dto.js';
import { monthAlreadyClosed, monthNotClosable } from './errors.js';
import { freezeMonth, type SnapshotDeps, type SnapshotFailure } from './freeze.js';

/**
 * Closes a month into a Snapshot. Only the month `closableMonth` offers today
 * can be closed, by the same rule the screen uses. The server reads the
 * balances, rates and plan itself, in one transaction (ADR 0019), so a phone
 * that has not refreshed cannot freeze stale figures.
 */
export const closeMonth =
  (deps: SnapshotDeps) =>
  async (userId: string, input: CloseMonthInput): Promise<Result<SnapshotDto, SnapshotFailure>> => {
    const month = parseMonthKey(input.month);
    if (!month) return err(new ValidationError('month: must be a month as YYYY-MM'));
    const today = personDay(deps.clock, input.closedOn);
    // One transaction reads and writes everything. Every check runs before the
    // first write: an `err` returned from a unit of work does not roll it back.
    return deps.uow(async (repos) => {
      const taken = await repos.snapshots.list(userId);
      if (taken.some((s) => s.month === input.month)) return err(monthAlreadyClosed());
      const closable = closableMonth(
        taken.map((s) => ({ month: parseMonthKey(s.month)! })),
        today,
      );
      if (!closable || monthKey(closable) !== input.month) return err(monthNotClosable());
      const frozen = await freezeMonth(deps.registry, repos, {
        userId,
        month,
        today,
        comment: input.comment ?? null,
      });
      if (frozen.isErr()) return err(frozen.error);
      // A close that slipped in between still meets the unique key: nothing is written then.
      const row = await repos.snapshots.insertClosed(userId, {
        month: input.month,
        ...frozen.value,
      });
      return row ? ok(toSnapshotDto(row)) : err(monthAlreadyClosed());
    });
  };
