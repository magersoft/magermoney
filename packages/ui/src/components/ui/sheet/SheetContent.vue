<script setup lang="ts">
import type { DialogContentEmits, DialogContentProps } from 'reka-ui';

import type { HTMLAttributes } from 'vue';
import { XIcon } from '@lucide/vue';
import { reactiveOmit } from '@vueuse/core';
import {
  DialogClose,
  DialogContent,
  DialogPortal,
  injectDialogRootContext,
  useForwardPropsEmits,
} from 'reka-ui';
import { byTouch, focusName } from '../../../lib/cursor';
import { cn } from '../../../lib/utils';
import { useWayBack } from '../../../lib/way-back';
import { useSheetSwitch } from '../../quick-action/sheet-switch';
import { useSwipeDismiss } from '../../swipe-dismiss/use-swipe-dismiss';
import { useWritten } from '../../swipe-dismiss/use-written';
import SheetOverlay from './SheetOverlay.vue';

interface SheetContentProps extends DialogContentProps {
  class?: HTMLAttributes['class'];
  side?: 'top' | 'right' | 'bottom' | 'left';
  showCloseButton?: boolean;
  /**
   * What a screen reader calls the cross. This package has no translations of
   * its own, so the app hands over the word in the language it speaks.
   */
  closeLabel?: string;
}

defineOptions({
  inheritAttrs: false,
});

const props = withDefaults(defineProps<SheetContentProps>(), {
  side: 'right',
  showCloseButton: true,
  closeLabel: 'Close',
});
const emits = defineEmits<DialogContentEmits>();

const delegatedProps = reactiveOmit(props, 'class', 'side', 'showCloseButton', 'closeLabel');

const forwarded = useForwardPropsEmits(delegatedProps, emits);

/*
 * A sheet that rises from the bottom edge goes back the way it came: dragged
 * down, it closes. Every bottom sheet in the app is this one, so the gesture
 * lives here rather than on each screen.
 */
const dialog = injectDialogRootContext();
const written = useWritten();
const swipe = useSwipeDismiss(() => dialog.onOpenChange(false), {
  written: written.any,
  disabled: () => props.side !== 'bottom',
});

/* By touch a sheet opens on its name: the first thing in it may be a field, and that would bring the keyboard up. */
const { remember, goBack } = useWayBack();
const switching = useSheetSwitch();
function arrive(event: Event) {
  remember();
  /* It stands in for a form that is late. The keyboard went down meanwhile and is not to come back by itself. */
  if (switching.by === 'typing') switching.by = 'touch';
  if (!byTouch() || event.defaultPrevented) return;
  const panel = event.target as HTMLElement;
  if (focusName(panel.querySelector<HTMLElement>('[data-slot="sheet-title"]')))
    event.preventDefault();
}
</script>

<template>
  <DialogPortal>
    <SheetOverlay />
    <DialogContent
      data-slot="sheet-content"
      :data-side="side"
      :class="
        cn(
          'bg-popover text-popover-foreground fixed z-50 flex flex-col gap-4 bg-clip-padding text-sm shadow-lg transition duration-200 ease-in-out data-[side=bottom]:inset-x-0 data-[side=bottom]:bottom-0 data-[side=bottom]:h-auto data-[side=bottom]:border-t data-[side=left]:inset-y-0 data-[side=left]:left-0 data-[side=left]:h-full data-[side=left]:w-3/4 data-[side=left]:border-r data-[side=right]:inset-y-0 data-[side=right]:right-0 data-[side=right]:h-full data-[side=right]:w-3/4 data-[side=right]:border-l data-[side=top]:inset-x-0 data-[side=top]:top-0 data-[side=top]:h-auto data-[side=top]:border-b data-[side=left]:sm:max-w-sm data-[side=right]:sm:max-w-sm data-open:animate-in data-open:fade-in-0 data-[side=bottom]:data-open:slide-in-from-bottom-10 data-[side=left]:data-open:slide-in-from-left-10 data-[side=right]:data-open:slide-in-from-right-10 data-[side=top]:data-open:slide-in-from-top-10 data-closed:animate-out data-closed:fade-out-0 data-[side=bottom]:data-closed:slide-out-to-bottom-10 data-[side=left]:data-closed:slide-out-to-left-10 data-[side=right]:data-closed:slide-out-to-right-10 data-[side=top]:data-closed:slide-out-to-top-10',
          props.class,
        )
      "
      v-bind="{ ...$attrs, ...forwarded }"
      v-on="{ ...swipe, ...written.on }"
      @interact-outside="written.hold"
      @open-auto-focus="arrive"
      @close-auto-focus="goBack"
    >
      <!-- The grip says the sheet can be dragged; the gesture works from anywhere but a field. -->
      <div
        v-if="side === 'bottom'"
        data-slot="sheet-grip"
        aria-hidden="true"
        class="bg-muted-foreground/30 mx-auto -mb-2 mt-2 h-1 w-10 shrink-0 rounded-full"
      />
      <slot />

      <!--
        The quick-action sheet's cross, pinned where its header puts it: 44px
        to touch, a 20px glyph, 12px down and 8px in from the panel's corner.
        Whichever sheet opens, the way out looks and answers the same.
      -->
      <DialogClose v-if="showCloseButton" data-slot="sheet-close" as-child>
        <button
          type="button"
          class="text-muted-foreground hover:bg-surface-sunken hover:text-ink focus-visible:outline-ring absolute top-3 right-2 grid size-11 place-items-center rounded-full outline-offset-2 focus-visible:outline-2"
        >
          <XIcon aria-hidden="true" class="size-5" />
          <span class="sr-only">{{ closeLabel }}</span>
        </button>
      </DialogClose>
    </DialogContent>
  </DialogPortal>
</template>
