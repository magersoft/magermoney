import { watch } from 'vue';
import type { QueryClient } from '@tanstack/vue-query';
import { dropToasts, useToast } from '@magermoney/ui';
import { CACHE_OWNER_KEY, claimCache } from '@/shared/api/cache-owner';
import { SessionMutationCache } from '@/shared/api/session-hold';
import { countUnsentWrites } from '@/shared/api/unsaved-writes';
import { forgetPreviousAccount } from '@/shared/cache/client-caches';
import { caught } from '@/shared/errors/caught';
import { i18n } from './i18n';
import { replayOfflineMutations } from './query';

/** Stays until it is closed: the switch may happen while nobody is looking. */
function tellUnsent(n: number): string | number {
  const { t } = i18n.global;
  return useToast().toast(() => t('auth.previousUnsent', { n }, n), {
    duration: Infinity,
    action: {
      get label() {
        return t('sheet.close');
      },
      onClick: () => undefined,
    },
  });
}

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
 *   too (`forgetPreviousAccount`). Legacy worker cleanup is best effort.
 * - When that happens in an open tab, it says how many of the previous person's
 *   writes went. They may exist nowhere else, and only that person can tell
 *   whether they were saved (ADR 0017). The message is for whoever is signed
 *   in right after the change, so the next change or end of session takes it.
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
  let isRestored = false;
  /**
   * The message on screen. Each has its own id: `vue-sonner` would close a new
   * one raised under the id of a message that is still on its way out.
   */
  let told: string | number | undefined;
  const cache = qc.getMutationCache();
  // Without Web Locks a reconnect can resume even a partially hydrated queue.
  if (cache instanceof SessionMutationCache)
    cache.holdWhileSignedOut(() => isRestored && userId() !== null);

  const signedIn = async (id: string | null): Promise<void> => {
    if (!isRestored || id === null) return;
    const before = qc.getQueryData<string>(CACHE_OWNER_KEY);
    const unsent = before && before !== id ? countUnsentWrites(qc, before) : 0;
    const changedHands = claimCache(qc, id);
    /* They name what the previous person has, and this one may be looking already. */
    if (changedHands) dropToasts();
    if (unsent) told = tellUnsent(unsent);
    if (changedHands) await forgetPreviousAccount();
    replayOfflineMutations(qc).catch((error: unknown) => {
      caught(error, 'Could not replay the writes made offline');
      console.error('Could not replay the writes made offline', error);
    });
  };
  watch(
    userId,
    (id) => {
      if (told !== undefined) useToast().toast.dismiss(told);
      told = undefined;
      void signedIn(id);
    },
    { flush: 'sync' },
  );

  return restored.then(() => {
    isRestored = true;
    return signedIn(userId());
  });
}
