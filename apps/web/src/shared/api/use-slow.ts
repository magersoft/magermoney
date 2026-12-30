import { readonly, shallowRef, watch, type Ref } from 'vue';
import { afterWaiting, SLOW_AFTER } from './write-time';

/**
 * Whether a wait has gone on for longer than usual, for a screen that has to say so in
 * itself: before the sign-in nobody raises a notice (`useWriteWords` is the account's).
 */
export function useSlow(waiting: () => boolean, after = SLOW_AFTER): Readonly<Ref<boolean>> {
  const slow = shallowRef(false);
  watch(
    waiting,
    (now, _was, onCleanup) => {
      slow.value = false;
      if (now) onCleanup(afterWaiting(after, () => (slow.value = true)));
    },
    { immediate: true },
  );
  return readonly(slow);
}
