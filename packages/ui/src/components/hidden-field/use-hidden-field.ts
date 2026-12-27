import { computed, nextTick, watch, type ComponentPublicInstance, type ShallowRef } from 'vue';
import { amountsHidden } from '../../lib/amount-privacy';

/**
 * Swaps an amount's input for `HiddenField` and back without losing the focus:
 * whichever of the two is on the page holds it if the other one did.
 */
export function useHiddenField(
  field: Readonly<ShallowRef<HTMLElement | ComponentPublicInstance | null>>,
) {
  const element = (): HTMLElement | null => {
    const now = field.value;
    return now && '$el' in now ? (now.$el as HTMLElement) : now;
  };
  const focus = () => void nextTick(() => element()?.focus());
  const hidden = computed(amountsHidden);
  // Before the swap: afterwards the element that had the focus is gone.
  watch(hidden, () => {
    const had = element();
    if (had && had === document.activeElement) focus();
  });
  return { hidden, focus };
}
