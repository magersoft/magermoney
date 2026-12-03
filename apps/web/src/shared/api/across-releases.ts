import type { PersistedClient, Persister } from '@tanstack/query-persist-client-core';
import { OFFLINE_KEY } from './pending-ids';

/**
 * The persisted cache outlives the release that wrote it. A cached answer is
 * shaped by the code that fetched it, and the next release may read it
 * differently, so on a version change the answers go. The writes parked
 * offline do not: they are what the person did, and the only copy of it. They
 * come across with everything under `OFFLINE_KEY`, the queue's own bookkeeping
 * (the pending ids an edit behind a create resolves its row with), and the next
 * release replays them.
 *
 * A parked write comes without the snapshot its optimistic patch took (the
 * mutation's `context`). The snapshot is a copy of those same dropped answers,
 * and a write the server refuses would roll the screen back onto it; with no
 * snapshot the refused write leaves the screen to its refetch.
 *
 * Within one release the cache comes back whole, as before. The age limit is
 * the caller's and still applies: the stored timestamp is left alone.
 */
export function acrossReleases(persister: Persister, release: string): Persister {
  return {
    persistClient: (client) => persister.persistClient(client),
    removeClient: () => persister.removeClient(),
    async restoreClient(): Promise<PersistedClient | undefined> {
      const stored = await persister.restoreClient();
      if (!stored || stored.buster === release) return stored;
      return {
        ...stored,
        buster: release,
        clientState: {
          mutations: stored.clientState.mutations.map((write) => ({
            ...write,
            state: { ...write.state, context: undefined },
          })),
          queries: stored.clientState.queries.filter(
            ({ queryKey }) => queryKey[0] === OFFLINE_KEY[0],
          ),
        },
      };
    },
  };
}
