import { computed, ref } from 'vue';
import type { MutationKey, QueryClient } from '@tanstack/vue-query';
import { answeredOrParked, followWrite } from './offline-write';
import { isReplayed } from './replayed';

/** Only the sheet can leave early. The journal keeps its turn through the
 * refetch, including after a restart. No callbacks go into stored variables. */
export function useJournalCreate<T, V extends { ownerId: string | null }>(
  client: QueryClient,
  mutationKey: MutationKey,
  owner: () => string | null,
) {
  const active = ref(0);
  const send = async (vars: V, show?: (answer: T) => boolean) => {
    const cache = client.getMutationCache();
    const refresh = client.getMutationDefaults(mutationKey).onSettled;
    let received!: (data: T) => void;
    const receipt = new Promise<T>((resolve) => {
      received = resolve;
    });
    let waiting = true;
    const mutation = cache.build<T, Error, V, unknown>(client, {
      mutationKey,
      onSettled(data, error, ...rest) {
        // The default onSuccess has already linked pending ids. An old answer
        // or a changed list still needs the read before the sheet can leave.
        if (
          waiting &&
          !error &&
          data &&
          !isReplayed(data) &&
          owner() === vars.ownerId &&
          (!show || show(data))
        )
          received(data);
        return refresh?.(data, error, ...rest);
      },
    });
    const write = followWrite(mutation);
    const stop = cache.subscribe((event) => {
      if (event.type === 'updated' && event.mutation === mutation) write.update();
    });
    active.value++;
    try {
      return await answeredOrParked(Promise.race([mutation.execute(vars), receipt]), write);
    } finally {
      waiting = false;
      stop();
      active.value--;
    }
  };
  return { send, isPending: computed(() => active.value > 0) };
}
