<script setup lang="ts">
import type { ComboboxInputEmits, ComboboxInputProps } from 'reka-ui';

import type { HTMLAttributes } from 'vue';
import { SearchIcon } from '@lucide/vue';
import { reactiveOmit } from '@vueuse/core';
import { ComboboxInput, useForwardPropsEmits } from 'reka-ui';
import { nextTick, onMounted, ref, useTemplateRef } from 'vue';
import { byTouch } from '../../../lib/cursor';
import { cn } from '../../../lib/utils';

defineOptions({
  inheritAttrs: false,
});

const props = defineProps<
  ComboboxInputProps & {
    class?: HTMLAttributes['class'];
  }
>();

const emits = defineEmits<ComboboxInputEmits>();

const delegatedProps = reactiveOmit(props, 'class');

const forwarded = useForwardPropsEmits(delegatedProps, emits);

/*
 * Reka puts the cursor here the moment the list opens, and on a phone the
 * keyboard then covers half of what was opened to be chosen from. It cannot be
 * told not to, but a field that is off for that moment takes no cursor: by
 * touch the focus goes to the list, and a tap here starts the search.
 */
const asleep = ref(byTouch());
const field = useTemplateRef<HTMLElement>('field');
onMounted(async () => {
  if (!asleep.value) return;
  await nextTick();
  asleep.value = false;
  field.value
    ?.closest<HTMLElement>('[data-slot="combobox-content"]')
    ?.focus({ preventScroll: true });
});
</script>

<template>
  <!--
    The upstream component wraps this in `input-group`, which this design system
    does not carry. The wrapper is the same two things without it: the search
    mark, and a rule under the field that separates it from the list.
  -->
  <div ref="field" data-slot="combobox-input-wrapper" class="border-border border-b p-2">
    <!--
      A field, drawn as one: the search used to run edge to edge with a rule
      beneath it, which put the text hard against the popup's corner and read
      as a heading someone had left a caret in.
    -->
    <div
      class="bg-surface-sunken focus-within:outline-ring flex h-11 items-center gap-2.5 rounded-lg px-3 outline-offset-[-2px] focus-within:outline-2"
    >
      <SearchIcon class="size-4 shrink-0 opacity-50" />
      <!--
        16px on a phone, and no smaller: Safari zooms the whole page into any
        field it has to magnify to read, and coming back out of that zoom is
        manual. The desktop size is the one the rest of the popup is set in.
      -->
      <ComboboxInput
        data-slot="combobox-input"
        :class="
          cn(
            'placeholder:text-muted-foreground h-full min-w-0 flex-1 bg-transparent text-base leading-none outline-hidden disabled:cursor-not-allowed disabled:opacity-50 md:text-sm',
            props.class,
          )
        "
        v-bind="{ ...$attrs, ...forwarded, ...(asleep ? { disabled: true } : {}) }"
      />
    </div>
  </div>
</template>
