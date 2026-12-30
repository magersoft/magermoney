<script setup lang="ts">
/**
 * `pending` is the wait for what the press has started (TASK-204). It is not `disabled`:
 * the button keeps its colour, its size and the focus, and says what it is doing with
 * `pendingLabel`, «Saving…», beside a ring. The press is seen at once, the ring by the one
 * rule of `usePendingLook`. Until the answer no press gets through, to the form included.
 *
 * Only the button that was pressed waits. The ones beside it, which cannot be pressed
 * meanwhile, are `disabled`.
 *
 * The words lie over the label, which keeps its room and stays the button's name; they
 * are heard once, from `announce`. A short label on a button that is
 * only as wide as it is needs `reserve`: room for both from the start.
 */
import type { PrimitiveProps } from 'reka-ui';
import { computed, watch, type HTMLAttributes } from 'vue';
import type { ButtonVariants } from '.';
import { Primitive } from 'reka-ui';
import { announce } from '../../../lib/announce';
import { usePendingLook } from '../../../lib/pending';
import { cn } from '../../../lib/utils';
import PendingRing from '../../pending/PendingRing.vue';
import { buttonVariants } from '.';

interface Props extends PrimitiveProps {
  variant?: ButtonVariants['variant'];
  size?: ButtonVariants['size'];
  class?: HTMLAttributes['class'];
  disabled?: boolean;
  /** What this button has started is on its way. */
  pending?: boolean;
  /** What it is doing meanwhile: «Saving…». A screen reader hears it as well. */
  pendingLabel?: string | undefined;
  /** Room for `pendingLabel` from the start, where it is longer than the label. */
  reserve?: boolean;
  /** A row with much to say keeps it all, and shows the wait in itself with a `PendingLine`. */
  inside?: boolean;
}

const props = withDefaults(defineProps<Props>(), {
  as: 'button',
  pendingLabel: undefined,
});

const shown = usePendingLook(() => props.pending);
const look = computed(() =>
  !shown.value || props.inside ? undefined : props.size?.startsWith('icon') ? 'ring' : 'words',
);
watch(
  shown,
  (now) => {
    if (now && props.pending && props.pendingLabel && !props.inside) announce(props.pendingLabel);
  },
  { immediate: true },
);

/**
 * Before any handler of the button's own: at the button itself, capturing ones come first.
 * It is there only while it is needed: a second handler on one element makes Vue leave out
 * a press of the same millisecond the first was put on in, and a stopped clock is one.
 */
function hold(event: Event) {
  event.preventDefault();
  event.stopImmediatePropagation();
}
</script>

<template>
  <Primitive
    data-slot="button"
    :data-variant="variant"
    :data-size="size"
    :as="as"
    :as-child="asChild"
    :disabled="(disabled && !pending) || undefined"
    :aria-disabled="pending ? 'true' : undefined"
    :aria-busy="pending ? 'true' : undefined"
    :data-pending="pending ? '' : undefined"
    :data-pending-look="look"
    :class="cn(buttonVariants({ variant, size }), look && 'relative', props.class)"
    v-bind="pending ? { onClickCapture: hold } : {}"
  >
    <span v-if="reserve" class="grid justify-items-center">
      <span class="[grid-area:1/1]"><slot /></span>
      <span
        aria-hidden="true"
        :data-words="pendingLabel"
        class="invisible h-0 overflow-clip ps-[1.5em] [grid-area:1/1] after:content-[attr(data-words)]"
      />
    </span>
    <slot v-else />
    <template v-if="look && !asChild">
      <!-- A retry can start while the ring is still visible. WebKit drops the click
           if the element under the pointer disappears before release. -->
      <span
        aria-hidden="true"
        data-slot="button-pending"
        class="pointer-events-none absolute inset-0 flex items-center gap-[0.35em] [justify-content:inherit] [padding-inline:inherit]"
      >
        <slot name="pending">
          <PendingRing :class="look === 'ring' && 'size-[min(100%,2.25rem)]'" />
          <template v-if="look === 'words'">{{ pendingLabel }}</template>
        </slot>
      </span>
    </template>
  </Primitive>
</template>
