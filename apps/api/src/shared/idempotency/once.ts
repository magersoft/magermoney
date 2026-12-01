import { createHash } from 'node:crypto';
import type { Result } from 'neverthrow';
import { addDays, type Clock } from '@magermoney/domain';
import type { Repos } from '../../app.js';
import type { UnitOfWork } from '../db/unit-of-work.js';
import type { StoredResponse } from './idempotency-repository.js';

/**
 * How long a key answers repeats. Automatic retries land within seconds; a
 * write parked offline is replayed at most a week later, because a persisted
 * cache older than that is not restored (`PERSIST_MAX_AGE` in the web app).
 * Thirty days is that week with room to spare.
 */
export const IDEMPOTENCY_TTL_DAYS = 30;

/** The repositories and the unit of work a create runs with. Inside `once` both are bound to its transaction. */
export interface WriteDeps {
  uow: UnitOfWork<Repos>;
  repos: Repos;
}

export interface OnceDeps extends WriteDeps {
  clock: Clock;
}

export interface OnceRequest {
  userId: string;
  key: string;
  fingerprint: string;
}

export type Once<T, E> =
  /** The key was new: the create ran, and its result is the answer. */
  | { kind: 'ran'; result: Result<T, E> }
  /** The key had answered before: this is that answer, nothing was written. */
  | { kind: 'replayed'; response: StoredResponse }
  /** The key belongs to a different request (another body or endpoint). */
  | { kind: 'reused' }
  /** The key is taken by a request that has not finished. */
  | { kind: 'in_progress' };

/** JSON with object keys in a fixed order, so the same body always hashes the same. */
export function canonicalJson(value: unknown): string {
  const sorted = (v: unknown): unknown => {
    if (Array.isArray(v)) return v.map(sorted);
    if (v === null || typeof v !== 'object') return v;
    const obj = v as Record<string, unknown>;
    return Object.fromEntries(
      Object.keys(obj)
        .filter((k) => obj[k] !== undefined)
        .sort()
        .map((k) => [k, sorted(obj[k])]),
    );
  };
  return JSON.stringify(sorted(value)) ?? 'null';
}

/** What makes two requests "the same": the method, the path (ids included) and the body. */
export const fingerprint = (method: string, path: string, body: unknown): string =>
  createHash('sha256')
    .update(`${method.toUpperCase()} ${path}\n${canonicalJson(body)}`)
    .digest('hex');

/**
 * Runs a create at most once per key. The key, the write and the stored answer
 * share one transaction, so a key is never kept for a write that rolled back,
 * and a parallel repeat waits for the first request instead of writing again.
 *
 * Only a success is remembered. A use case refuses before its first write, so a
 * refusal leaves nothing behind and a repeat simply runs again.
 */
export function once<T, E>(
  deps: OnceDeps,
  req: OnceRequest,
  status: number,
  run: (tx: WriteDeps) => Promise<Result<T, E>>,
): Promise<Once<T, E>> {
  return deps.uow(async (repos): Promise<Once<T, E>> => {
    const store = repos.idempotency;
    await store.purge(req.userId, addDays(deps.clock.today(), -IDEMPOTENCY_TTL_DAYS));
    const claimed = await store.claim(
      req.userId,
      req.key,
      req.fingerprint,
      deps.clock.now().toISOString(),
    );
    if (!claimed) {
      const found = await store.find(req.userId, req.key);
      // Gone between the two statements: only a first request giving the key back does that.
      if (!found) return { kind: 'in_progress' };
      if (found.fingerprint !== req.fingerprint) return { kind: 'reused' };
      if (!found.response) return { kind: 'in_progress' };
      return { kind: 'replayed', response: found.response };
    }
    // The use case opens its own unit of work; here that joins this transaction.
    const inThisTransaction: UnitOfWork<Repos> = (fn) => fn(repos);
    const result = await run({ uow: inThisTransaction, repos });
    if (result.isOk()) await store.complete(req.userId, req.key, { status, body: result.value });
    else await store.release(req.userId, req.key);
    return { kind: 'ran', result };
  });
}
