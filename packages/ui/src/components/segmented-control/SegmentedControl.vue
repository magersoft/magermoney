<script setup lang="ts">
/**
 * Two to four mutually exclusive views of one screen. A radio group, not tabs:
 * the caller decides what the choice shows, and the control promises only that
 * exactly one segment is chosen and that the arrow keys move between them.
 */
import { cn } from '../../lib/utils';
import { moveByArrows } from './radio-keys';
import type { SegmentedOption } from './types';

const props = withDefaults(
  defineProps<{
    modelValue: string;
    options: SegmentedOption[];
    ariaLabel?: string;
    class?: string;
  }>(),
  { ariaLabel: undefined, class: '' },
);
const emit = defineEmits<{ 'update:modelValue': [value: string] }>();
</script>

<template>
  <div
    role="radiogroup"
    :aria-label="ariaLabel"
    data-slot="segmented-control"
    :class="cn('flex items-center gap-0.5 rounded-lg bg-surface-sunken p-0.5', props.class)"
  >
    <button
      v-for="(option, index) in options"
      :key="option.value"
      type="button"
      role="radio"
      :lang="option.lang"
      :aria-checked="option.value === modelValue ? 'true' : 'false'"
      :tabindex="option.value === modelValue ? 0 : -1"
      :data-value="option.value"
      :data-testid="`segment-${option.value}`"
      class="min-h-9 min-w-0 flex-1 truncate rounded-lg px-3 py-1 text-sm select-none outline-offset-2 transition-colors duration-fast focus-visible:outline-2 focus-visible:outline-ring pointer-coarse:min-h-11"
      :class="
        option.value === modelValue
          ? 'bg-surface-raised font-semibold text-foreground shadow-card ring-1 ring-card-edge'
          : 'text-muted-foreground hover:text-foreground'
      "
      @click="emit('update:modelValue', option.value)"
      @keydown="moveByArrows($event, index, options, (value) => emit('update:modelValue', value))"
    >
      {{ option.label }}
    </button>
  </div>
</template>
