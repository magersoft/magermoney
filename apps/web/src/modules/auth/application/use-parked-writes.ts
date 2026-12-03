import { getCurrentScope, onScopeDispose, readonly, ref, type Ref } from 'vue';
import { notifyManager, useQueryClient, type QueryClient } from '@tanstack/vue-query';

const waiting = (qc: QueryClient): number => qc.isMutating({ status: 'pending' });

/**
 * How many writes are waiting on this device for someone to sign in, as the
 * sign-in screen tells the person. With nobody signed in no write goes out: each
 * one still pending is held for a session or parked for a connection (ADR 0011),
 * and goes once its owner signs in. All of them are that owner's — the cache is
 * claimed for one person (`claimCache`) — so there is nobody else's to leave out.
 *
 * Follows the device as it changes: a write held as the session ended counts
 * the moment it pauses, and a sign-out in another tab, which clears the device,
 * takes the count back to nothing. Writes the server refused are not here: they
 * do not go out by themselves, and the unsaved card says so once signed in.
 *
 * Counted once the cache has finished changing, not inside its event: clearing
 * the cache announces each removal while the write is still in it, and empties
 * it only afterwards, so `useIsMutating` would go on showing the writes a
 * sign-out had just deleted.
 */
export function useParkedWrites(): Readonly<Ref<number>> {
  const qc = useQueryClient();
  const count = ref(waiting(qc));
  const stop = qc.getMutationCache().subscribe(() => {
    notifyManager.schedule(() => {
      count.value = waiting(qc);
    });
  });
  if (getCurrentScope()) onScopeDispose(stop);
  return readonly(count);
}
