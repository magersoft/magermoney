<script setup lang="ts">
/**
 * A field that looks like a row (reference slide 13): icon, label, the value it
 * currently holds, chevron. The reference's forms are built out of these
 * instead of bordered inputs, and the reason it works is that most of what a
 * money form asks for is a choice rather than something to type — an account, a
 * category, a date.
 *
 * It is a real control, not a styled line of text. Its accessible name is the
 * label and the value together, because «Продукты» three rows into a form is a
 * value nobody can place; an error is announced rather than only reddened; and
 * the whole row, 56px of it, is the target.
 *
 * It owns no picker. Pressing it asks the screen to open one, which is what
 * lets the same row stand in front of a sheet, a select and a calendar.
 */
import { useId } from 'vue';
import type { HTMLAttributes } from 'vue';
import { ChevronRightIcon } from '@lucide/vue';
import { cn } from '../../lib/utils';
import FieldNote from './FieldNote.vue';
import { fieldShell } from './shell';

const props = withDefaults(
  defineProps<{
    /** What the field is: «Категория». */
    label: string;
    /** What it holds now, as the screen formats it. */
    value?: string | undefined;
    /** Stands in for the value while there is none: «Выбрать». */
    placeholder?: string | undefined;
    /** The word for «may stay empty»: «необязательно». */
    optional?: string | undefined;
    hint?: string | undefined;
    /** What is wrong, in the screen's words. Announced, not only coloured. */
    error?: string | undefined;
    disabled?: boolean;
    class?: HTMLAttributes['class'];
  }>(),
  {
    value: undefined,
    placeholder: undefined,
    optional: undefined,
    hint: undefined,
    error: undefined,
    disabled: false,
    class: '',
  },
);

const emit = defineEmits<{ open: [] }>();

const id = useId();
const labelId = `${id}-label`;
const valueId = `${id}-value`;
const noteId = `${id}-note`;
</script>

<template>
  <button
    type="button"
    data-slot="field-row"
    data-field-shell
    :disabled="props.disabled"
    :data-empty="props.value ? 'false' : 'true'"
    :aria-labelledby="`${labelId} ${valueId}`"
    :aria-invalid="props.error ? 'true' : undefined"
    :aria-describedby="props.error || props.hint ? noteId : undefined"
    :class="
      cn(
        fieldShell({ ...props, focus: 'self' }),
        'duration-fast ease-out-quart hover:bg-surface-sunken/60 transition-colors',
        'disabled:pointer-events-none motion-reduce:transition-none',
        props.class,
      )
    "
    @click="emit('open')"
  >
    <span
      v-if="$slots.icon"
      data-slot="field-row-icon"
      aria-hidden="true"
      class="text-muted-foreground grid size-6 shrink-0 place-items-center"
    >
      <slot name="icon" />
    </span>

    <span class="flex min-w-0 flex-1 flex-col gap-0.5">
      <span :id="labelId" data-slot="field-row-label" class="text-muted-foreground text-xs"
        >{{ props.label }}<template v-if="props.optional">, {{ props.optional }}</template></span
      >
      <span
        :id="valueId"
        data-slot="field-row-value"
        :class="
          cn(
            'text-base font-medium break-words',
            !props.value && 'text-muted-foreground font-normal',
          )
        "
        >{{ props.value ?? props.placeholder }}</span
      >
      <FieldNote :id="noteId" :error="props.error" :hint="props.hint" />
    </span>

    <ChevronRightIcon
      data-slot="row-chevron"
      aria-hidden="true"
      class="text-muted-foreground pointer-events-none size-5 shrink-0"
    />
  </button>
</template>
