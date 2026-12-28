import {
  computed,
  nextTick,
  toValue,
  watch,
  type ComponentPublicInstance,
  type MaybeRefOrGetter,
} from 'vue';
import { amountsHidden } from '../../lib/amount-privacy';
import { focusField } from '../../lib/cursor';

/**
 * Swaps an amount's input for `HiddenField` and back without losing the focus:
 * whichever of the two is on the page holds it if the other one did.
 */
export function useHiddenField(
  field: MaybeRefOrGetter<HTMLElement | ComponentPublicInstance | null | undefined>,
) {
  const element = (): HTMLElement | null | undefined => {
    const now = toValue(field);
    return now && '$el' in now ? (now.$el as HTMLElement) : now;
  };
  /* The person tapped this very field and said «show»: the cursor is what they asked for. */
  const focus = () => void nextTick(() => element()?.focus());
  const hidden = computed(amountsHidden);
  // Before the swap: afterwards the element that had the focus is gone.
  watch(hidden, () => {
    const had = element();
    if (had && had === document.activeElement) void nextTick(() => focusField(element()));
  });
  return { hidden, focus };
}
