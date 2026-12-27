import { watch } from 'vue';
import type { QueryClient } from '@tanstack/vue-query';
import { claimCache } from '@/shared/api/cache-owner';
import { SessionMutationCache } from '@/shared/api/session-hold';
import { forgetPreviousAccount } from '@/shared/cache/client-caches';
import { replayOfflineMutations } from './query';

/**
 * Ties the cache to whoever is signed in (ADR 0011).
 *
 * - While nobody is, no write goes out: each waits for a session the way it
 *   waits for a connection (`SessionMutationCache`).
 * - Once the persisted cache is back, and from then on each time someone signs
 *   in, the cache is claimed for them (`claimCache`): kept if it was theirs,
 *   emptied of the previous person's otherwise. Synchronously, as the session
 *   changes, so the sign-in screen cannot navigate onto someone else's data.
 *   When it changed hands, what the previous account left outside it goes
 *   too (`forgetPreviousAccount`): the service worker's copy of its answers
 *   would stand in for the new person's on any request that timed out.
 * - Then their parked writes go out, and the screens they touch are refetched.
 *
 * Never before the restore: a claim on the empty cache would be overwritten by
 * the stored owner, and the stored answers would come back after it. The
 * promise settles once the restored cache has been claimed, or left for
 * whoever signs in; nothing that shows data should be mounted before it.
 */
export function bindCacheToSession(
  qc: QueryClient,
  userId: () => string | null,
  restored: Promise<void>,
): Promise<void> {
  // A failed refresh still has the last answer. Keep it for this owner on
  // restart, just as the open screen does. Never save a failed first read.
  const defaults = qc.getDefaultOptions();
  qc.setDefaultOptions({
    ...defaults,
    dehydrate: { ...defaults.dehydrate, shouldDehydrateQuery: (q) => q.state.data !== undefined },
  });
  const cache = qc.getMutationCache();
  if (cache instanceof SessionMutationCache) cache.holdWhileSignedOut(() => userId() !== null);

  let isRestored = false;
  const signedIn = async (id: string | null): Promise<void> => {
    if (!isRestored || id === null) return;
    // The claim is synchronous; what lies outside the query cache is gone
    // before anything is sent, since sending refetches what the writes touch.
    if (claimCache(qc, id)) await forgetPreviousAccount();
    replayOfflineMutations(qc).catch((error: unknown) => {
      console.error('Could not replay the writes made offline', error);
    });
  };
  watch(userId, (id) => void signedIn(id), { flush: 'sync' });

  return restored.then(() => {
    isRestored = true;
    return signedIn(userId());
  });
}
