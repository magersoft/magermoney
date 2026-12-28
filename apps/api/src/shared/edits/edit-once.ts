import type { Context } from 'hono';
import { err, ok, type Result } from 'neverthrow';
import { NO_RECORD, RECORD_CHANGED, RECORD_VERSION_HEADER } from '@magermoney/contracts';
import { sameValue } from '@magermoney/domain';
import type { AppEnv, Repos } from '../../app.js';
import type { UnitOfWork } from '../db/unit-of-work.js';
import { ConflictError, toHttpError, type AppError } from '../errors/http.js';
import type { WriteDeps } from '../idempotency/once.js';

export interface EditOf<T extends object> {
  /** Which record this is, among the person's own: `goals/<id>`. */
  record: string;
  /** The record as an answer shows it; `null` when the person has none. */
  read(tx: WriteDeps): Promise<T | null>;
  /**
   * What the edit asks for, field by field, to know its repeat by; or the answer
   * itself, where the request does not say it in the fields of the record.
   */
  asks: object | ((current: T, tx: WriteDeps) => Promise<boolean>);
  /** A record that is not there is one the edit makes, not a 404 (a manual rate). */
  makes?: boolean;
  /** A repeat runs again: what it writes depends on more than it asks for (a retake). */
  runsAgain?: boolean;
  run(tx: WriteDeps): Promise<Result<T, AppError>>;
}

/** Whether the record reads as an edit of these fields leaves it. */
export const readsAs = (current: object, fields: object): boolean =>
  Object.entries(fields).every(
    ([field, value]) =>
      value === undefined || sameValue(field, value, (current as Record<string, unknown>)[field]),
  );

/**
 * Answers an edit of a record, over the version the person saw (ADR 0031). Of
 * two edits the later one stays, in whatever order they arrive: the older one
 * carries a version the record no longer has, writes nothing and is answered
 * with the record as it is. Without the header the edit is written as before.
 *
 * The comparison and the write share a transaction behind one lock, so nothing
 * slips in between. An edit without a version takes the lock too.
 */
export async function editOnce<T extends object & { version?: string | undefined }>(
  c: Context<AppEnv>,
  deps: WriteDeps,
  edit: EditOf<T>,
) {
  const said = c.req.header(RECORD_VERSION_HEADER);
  const result = await deps.uow(async (repos): Promise<Result<T, AppError>> => {
    // The use case opens its own unit of work; here that joins this transaction.
    const inThisTransaction: UnitOfWork<Repos> = (fn) => fn(repos);
    const tx: WriteDeps = { uow: inThisTransaction, repos };
    await repos.edits.hold(c.var.userId, edit.record);
    if (said === undefined) return edit.run(tx);

    const current = await edit.read(tx);
    // A record of somebody else, or none: the use case has its own words for that.
    if (!current && !edit.makes) return edit.run(tx);
    if ((current ? current.version : NO_RECORD) === said) return edit.run(tx);
    if (current && (await reads(current))) return edit.runsAgain ? edit.run(tx) : ok(current);
    return changed(current);

    async function reads(record: T) {
      return typeof edit.asks === 'function' ? edit.asks(record, tx) : readsAs(record, edit.asks);
    }
  });
  return result.match(
    (dto) => c.json(dto, 200),
    (e) => {
      const h = toHttpError(e);
      return c.json(h.body, h.status as 400);
    },
  );
}

const changed = (current: object | null) =>
  err(
    new ConflictError(RECORD_CHANGED, 'The record was changed since', {
      current: current as Record<string, unknown> | null,
    }),
  );
