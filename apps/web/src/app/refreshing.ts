import { computed, onScopeDispose, shallowRef, type ComputedRef } from 'vue';
import { useQueryClient } from '@tanstack/vue-query';
import { usePendingLook } from '@magermoney/ui';
import { showsOldNumbers } from '@/shared/query/old-numbers';
import { isOnScreen } from './screen-reads';

/**
 * What is on the screen is there from before and is being read anew. That happens on
 * almost every screen that is opened, and mostly ends before anybody looks: it is told
 * of only when it takes long enough to be asked about. Numbers of two times beside each
 * other (`useOldNumbers`) are told of at once.
 */
export const REFRESH_AFTER = 1_000;

/** Whether the open screen shows what it had while it waits for what is new. */
export function useRefreshing(): ComputedRef<boolean> {
  const cache = useQueryClient().getQueryCache();
  const going = () =>
    cache
      .findAll({ type: 'active', fetchStatus: 'fetching' })
      .some((query) => query.state.data !== undefined && isOnScreen(query));
  const now = shallowRef(going());
  onScopeDispose(cache.subscribe(() => (now.value = going())));
  const shown = usePendingLook(() => now.value, REFRESH_AFTER);
  const apart = usePendingLook(showsOldNumbers, 0);
  return computed(() => shown.value || apart.value);
}
