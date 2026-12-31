import type { PersistedClient, Persister } from '@tanstack/query-persist-client-core';
import { compatibleAnswers } from './answer-cache';
import { OFFLINE_KEY } from './pending-ids';

/**
 * The persisted cache outlives the release that wrote it, and a long absence.
 * It holds two kinds of things. A cached answer is shaped by the code that
 * fetched it, the next release may read it differently, and after a week it
 * says little about the money today; it can always be fetched again. The
 * writes parked offline cannot: they are what the person did, and the only
 * copy of it. So on an incompatible version change, or once the cache is older than
 * `maxAge`, the answers go and the writes stay. They come across with
 * everything under `OFFLINE_KEY`, the queue's own bookkeeping (the pending ids
 * an edit behind a create resolves its row with, the unsaved list, the owner),
 * and are replayed. A create parked longer than the server keeps its key is
 * not; `setAsideExpiredWrites` puts it in the unsaved list instead.
 *
 * A carried write comes without the snapshot its optimistic patch took (the
 * mutation's `context`). The snapshot is a copy of those same dropped answers,
 * and a write the server refuses would roll the screen back onto it; with no
 * snapshot the refused write leaves the screen to its refetch.
 *
 * Within one release and `maxAge` the cache comes back whole, as before. The
 * age is the time since the last save, as TanStack measures it; this replaces
 * TanStack's own limit, which would drop the writes with the answers.
 */
export function acrossReleases(
  persister: Persister,
  { release, maxAge }: { release: string; maxAge: number },
): Persister {
  return {
    persistClient(client) {
      // Dehydration includes the last answer after a failed refresh. Persist
      // only that answer, never the error payload. Retry on the next mount.
      for (const query of client.clientState.queries) {
        if (query.state.status !== 'error') continue;
        query.state = {
          ...query.state,
          status: 'success',
          error: null,
          fetchFailureReason: null,
          isInvalidated: true,
        };
      }
      return persister.persistClient(client);
    },
    removeClient: () => persister.removeClient(),
    async restoreClient(): Promise<PersistedClient | undefined> {
      const stored = await persister.restoreClient();
      if (!stored) return stored;
      const fresh = Date.now() - stored.timestamp <= maxAge;
      if (stored.buster === release && fresh) return stored;
      const compatible = fresh && compatibleAnswers(stored.buster);
      return {
        // Stamped now: what is left is current, and TanStack drops a cache with no stamp at all.
        timestamp: Date.now(),
        buster: release,
        clientState: {
          mutations: stored.clientState.mutations.map((write) => ({
            ...write,
            state: { ...write.state, context: undefined },
          })),
          queries: stored.clientState.queries.filter(
            ({ queryKey }) => compatible || queryKey[0] === OFFLINE_KEY[0],
          ),
        },
      };
    },
  };
}
