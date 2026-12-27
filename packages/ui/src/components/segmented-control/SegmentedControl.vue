<script setup lang="ts">
/**
 * Two to four mutually exclusive views of one screen. A radio group, not tabs:
 * the caller decides what the choice shows, and the control promises only that
 * exactly one segment is chosen and that the arrow keys move between them.
 */
import { cn } from '../../lib/utils';
import type { SegmentedOption } from './types';

const props = withDefaults(
  defineProps<{
    modelValue: string;
    options: SegmentedOption[];
    ariaLabel?: string;
    /**
     * Two in a row, or one where the text is large, for options whose names do
     * not fit side by side on a phone. They are never cut (Q-9).
     */
    wrap?: boolean;
    class?: string;
  }>(),
  { ariaLabel: undefined, wrap: false, class: '' },
);
const emit = defineEmits<{ 'update:modelValue': [value: string] }>();

const STEP: Record<string, number> = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 };

function onKeydown(e: KeyboardEvent, index: number) {
  const step = STEP[e.key];
  if (!step) return;
  e.preventDefault();
  const count = props.options.length;
  const nextIndex = (index + step + count) % count;
  const next = props.options[nextIndex];
  if (!next) return;
  emit('update:modelValue', next.value);
  // Focus follows selection, as in a native radio group.
  const group = (e.currentTarget as HTMLElement).parentElement;
  (group?.children[nextIndex] as HTMLElement | undefined)?.focus();
}
</script>

<template>
  <div
    role="radiogroup"
    :aria-label="ariaLabel"
    data-slot="segmented-control"
    :class="
      cn(
        'gap-0.5 rounded-lg bg-surface-sunken p-0.5',
        /* A column is 8.5rem or a third of the row, whichever is more: so never three. */
        props.wrap
          ? 'grid grid-cols-[repeat(auto-fit,minmax(min(100%,max(8.5rem,34%)),1fr))]'
          : 'flex items-center',
        props.class,
      )
    "
  >
    <button
      v-for="(option, index) in options"
      :key="option.value"
      type="button"
      role="radio"
      :aria-checked="option.value === modelValue ? 'true' : 'false'"
      :tabindex="option.value === modelValue ? 0 : -1"
      :data-value="option.value"
      :data-testid="`segment-${option.value}`"
      class="min-h-9 min-w-0 flex-1 rounded-lg py-1 text-sm select-none outline-offset-2 transition-colors duration-fast focus-visible:outline-2 focus-visible:outline-ring pointer-coarse:min-h-11"
      :class="[
        props.wrap ? 'px-1 text-balance' : 'truncate px-3',
        option.value === modelValue
          ? 'bg-surface-raised font-semibold text-foreground shadow-card ring-1 ring-card-edge'
          : 'text-muted-foreground hover:text-foreground',
      ]"
      @click="emit('update:modelValue', option.value)"
      @keydown="onKeydown($event, index)"
    >
      {{ option.label }}
    </button>
  </div>
</template>
