import { hashKey, type QueryClient, type QueryKey } from '@tanstack/vue-query';
import { readAgain } from './refreshed';

/** What each queue still owes a refetch of, per client: the keys of the writes that settled while others waited. */
const owed = new WeakMap<QueryClient, Map<string, QueryKey[]>>();

/**
 * The refetch after a write in a queue (a mutation `scope`). While another
 * write in the same queue is still on its way, a refetch would bring back what
 * the server holds now and paint over that write's optimistic patch — a deleted
 * row would reappear until its DELETE went out. So the refetch waits: the keys
 * are owed, and the last write to leave the queue refetches everything any of
 * them touched.
 *
 * A write counts itself: `onSettled` runs while the mutation is still pending.
 */
export function invalidateWhenDrained(
  qc: QueryClient,
  scopeId: string,
  keys: readonly QueryKey[],
): Promise<unknown> {
  const byScope = owed.get(qc) ?? new Map<string, QueryKey[]>();
  owed.set(qc, byScope);
  const due = [...(byScope.get(scopeId) ?? []), ...keys];
  const queued = qc.isMutating({ predicate: (m) => m.options.scope?.id === scopeId });
  if (queued > 1) {
    byScope.set(scopeId, due);
    return Promise.resolve();
  }
  byScope.delete(scopeId);
  const unique = [...new Map(due.map((key) => [hashKey(key), key])).values()];
  return Promise.all(unique.map((queryKey) => readAgain(qc, queryKey)));
}
