<script setup lang="ts">
/**
 * What is being written down: four kinds in one row, an icon over a short word
 * (TASK-178). A radio group, as `SegmentedControl` is, and the same raised card
 * under the chosen one, so on a phone and in a wide window it is one control.
 *
 * A column is as wide as its word needs and the rest is shared: with four equal
 * ones «Поступление» would not fit 320px. The width a word has when it is bold is
 * kept for it, so choosing another kind moves none of them. Where the text is
 * too large for a row the kinds stand two by two, and larger still one under
 * another: nothing is ever cut. Over the keyboard the row shares its line with
 * the way out, and at 320px the words fit that only at the smallest size there is.
 */
import type { KindOption } from './types';
import { moveByArrows } from '../segmented-control/radio-keys';

defineOptions({ inheritAttrs: false });
const props = defineProps<{ modelValue: string; options: readonly KindOption[] }>();
const emit = defineEmits<{ 'update:modelValue': [value: string] }>();
const TONE = { in: 'text-inflow', out: 'text-outflow' } as const;
</script>

<template>
  <div class="@container" :class="$attrs.class">
    <div
      role="radiogroup"
      data-slot="kind-picker"
      class="bg-surface-sunken grid gap-0.5 rounded-xl p-0.5 @min-[9rem]:grid-cols-[auto_auto] @min-[14.5rem]:flex"
      v-bind="{ ...$attrs, class: undefined }"
    >
      <button
        v-for="(kind, index) in props.options"
        :key="kind.value"
        type="button"
        role="radio"
        :aria-checked="kind.value === props.modelValue ? 'true' : 'false'"
        :aria-label="kind.name"
        :tabindex="kind.value === props.modelValue ? 0 : -1"
        :data-value="kind.value"
        :data-testid="`segment-${kind.value}`"
        class="duration-fast focus-visible:outline-ring flex min-h-[44px] grow items-center justify-center gap-2 rounded-lg px-0.5 py-1 text-xs outline-offset-2 transition-colors select-none focus-visible:outline-2 motion-reduce:transition-none @min-[9rem]:min-h-13 @min-[9rem]:flex-col @min-[9rem]:gap-0.5 @min-[9rem]:group-data-tight/sheet:min-h-11 @min-[9rem]:group-data-tight/sheet:gap-0 @max-[17rem]:group-data-tight/sheet:text-[0.6875rem]"
        :class="
          kind.value === props.modelValue
            ? 'bg-surface-raised text-foreground shadow-card ring-card-edge font-semibold ring-1'
            : 'text-muted-foreground hover:text-foreground'
        "
        @click="emit('update:modelValue', kind.value)"
        @keydown="
          moveByArrows($event, index, props.options, (value) => emit('update:modelValue', value))
        "
      >
        <component
          :is="kind.icon"
          v-if="kind.icon"
          aria-hidden="true"
          class="size-5 shrink-0 group-data-tight/sheet:hidden @min-[9rem]:group-data-tight/sheet:block"
          :class="kind.value === props.modelValue && kind.tone && TONE[kind.tone]"
          :stroke-width="kind.value === props.modelValue ? 2.25 : 1.75"
        />
        <span
          :data-word="kind.label"
          class="flex flex-col items-center whitespace-nowrap after:invisible after:h-0 after:overflow-hidden after:font-semibold after:content-[attr(data-word)]"
          >{{ kind.label }}</span
        >
      </button>
    </div>
  </div>
</template>
