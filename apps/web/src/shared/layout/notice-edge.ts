import { onDeactivated, onUnmounted, watch, type Ref } from 'vue';
import { useElementBounding } from '@vueuse/core';

/**
 * Where the notice over the screen ends, for the toasts, which come down to the
 * same place: one that says a record waits for the network would lie on the card
 * that says it was refused, and take the press meant for it. `--notice-edge` is
 * how far down the window it reaches now; 0 with none, or once it has gone by
 * with the page. `App.vue` puts the toasts under it.
 */
export function useNoticeEdge(notices: Ref<HTMLElement | null>): void {
  const { bottom, height } = useElementBounding(notices);
  const say = (edge: number) =>
    document.documentElement.style.setProperty('--notice-edge', `${Math.ceil(edge)}px`);
  watch([bottom, height], () => say(height.value > 0 ? Math.max(0, bottom.value) : 0), {
    immediate: true,
  });
  /* Behind the device lock there is no notice, and the shell is only put away. */
  onDeactivated(() => say(0));
  onUnmounted(() => say(0));
}
