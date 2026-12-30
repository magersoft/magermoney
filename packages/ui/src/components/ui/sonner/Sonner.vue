<script lang="ts" setup>
import type { ToasterProps } from 'vue-sonner';

import {
  CircleCheckIcon,
  InfoIcon,
  Loader2Icon,
  OctagonXIcon,
  TriangleAlertIcon,
  XIcon,
} from '@lucide/vue';
import { reactiveOmit, useEventListener } from '@vueuse/core';
import { Toaster as Sonner } from 'vue-sonner';
import { toaster } from '../../../lib/drop-toasts';
import { cn } from '../../../lib/utils';

const props = defineProps<ToasterProps>();
const delegatedProps = reactiveOmit(props, 'class', 'toastOptions');

const RING =
  'focus-visible:outline-solid! focus-visible:outline-2! focus-visible:outline-offset-2! focus-visible:outline-ring!';
/**
 * The library's own sheet is more specific than a class, hence the `!`. It gives
 * the text a size in px, so it does not grow with the person's text; a colour for
 * the second line that dark themes cannot be read in; and a button 24px high.
 * The button goes under the words where the two do not fit side by side.
 */
const CLASSES = {
  toast: `rounded-2xl flex-wrap! gap-x-3! gap-y-2! text-sm! ${RING}`,
  content: 'min-w-0 grow basis-40',
  description: 'text-muted-foreground! whitespace-pre-line empty:hidden',
  actionButton: `h-auto! min-h-11 justify-center rounded-lg! px-4! py-2! text-sm! max-w-full ms-auto! ${RING}`,
};

/*
 * The library holds its toasts while the pointer is over them, and knows nothing
 * of the keyboard: a toast would go from under the finger about to press its
 * button. So the focus is told to it as a pointer that came and stayed. A toast
 * that was tapped takes the focus as well, and that is nobody waiting.
 */
const held = (list: HTMLElement) =>
  list.contains(document.activeElement) &&
  document.activeElement!.matches('button, :focus-visible');
function hold({ currentTarget }: Event) {
  const list = currentTarget as HTMLElement;
  if (held(list)) list.dispatchEvent(new MouseEvent('mouseenter'));
}
/** The pointer has gone, the keyboard may be there still. */
function keep({ currentTarget }: Event) {
  const list = currentTarget as HTMLElement;
  if (held(list)) queueMicrotask(() => list.dispatchEvent(new MouseEvent('mouseenter')));
}
function release({ currentTarget, relatedTarget }: FocusEvent) {
  const list = currentTarget as HTMLElement;
  if (!list.contains(relatedTarget as Node | null))
    list.dispatchEvent(new MouseEvent('mouseleave'));
}
/* Safari leaves the focus where it was when something else is pressed. */
useEventListener('pointerdown', ({ target }) => {
  const active = document.activeElement as HTMLElement | null;
  const list = active?.closest('[data-sonner-toaster]');
  if (list && !list.contains(target as Node)) active!.blur();
});
</script>

<template>
  <Sonner
    ref="toaster"
    :class="cn('toaster group', props.class)"
    :style="{
      '--normal-bg': 'var(--popover)',
      '--normal-text': 'var(--popover-foreground)',
      '--normal-border': 'var(--border)',
      '--border-radius': 'var(--radius)',
      '--gray2': 'hsl(var(--popover) / 0.9)',
      '--gray3': 'var(--border)',
      '--gray4': 'var(--border)',
      '--gray5': 'var(--border)',
      '--gray12': 'var(--popover-foreground)',
    }"
    :toast-options="props.toastOptions ?? { classes: CLASSES }"
    v-bind="delegatedProps"
    @focusin="hold"
    @focusout="release"
    @mouseleave="keep"
  >
    <template #success-icon>
      <CircleCheckIcon class="size-4" />
    </template>
    <template #info-icon>
      <InfoIcon class="size-4" />
    </template>
    <template #warning-icon>
      <TriangleAlertIcon class="size-4" />
    </template>
    <template #error-icon>
      <OctagonXIcon class="size-4" />
    </template>
    <template #loading-icon>
      <div>
        <Loader2Icon class="size-4 animate-spin" />
      </div>
    </template>
    <template #close-icon>
      <XIcon class="size-4" />
    </template>
  </Sonner>
</template>
