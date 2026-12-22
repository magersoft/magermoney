import { onScopeDispose, readonly, shallowRef, type Ref } from 'vue';
import { onlineManager } from '@tanstack/vue-query';

/**
 * Whether the device can reach the API, as the query client sees it: the
 * same signal that parks a write offline. A screen whose action is online
 * only (ADR 0012) reads it to hold the action back and say why, instead of
 * letting a tap fail.
 */
export function useOnline(): Readonly<Ref<boolean>> {
  const online = shallowRef(onlineManager.isOnline());
  const stop = onlineManager.subscribe((isOnline) => {
    online.value = isOnline;
  });
  onScopeDispose(stop);
  return readonly(online);
}
