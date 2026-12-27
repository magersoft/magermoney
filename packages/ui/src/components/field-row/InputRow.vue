<script setup lang="ts">
/**
 * A field that is typed into: a name, a note, a date. The shell, the label and
 * the error are `FormField`'s; this puts an input inside it.
 */
import type { HTMLAttributes, InputHTMLAttributes } from 'vue';
import { cn } from '../../lib/utils';
import FormField from './FormField.vue';
import { FIELD_CONTROL } from './shell';

const props = withDefaults(
  defineProps<{
    /** What the field is: «Название». */
    label: string;
    modelValue: string;
    type?: InputHTMLAttributes['type'];
    placeholder?: string | undefined;
    /** The word for «may stay empty»: «необязательно». */
    optional?: string | undefined;
    required?: boolean;
    hint?: string | undefined;
    /** What is wrong, in the screen's words. */
    error?: string | undefined;
    disabled?: boolean;
    /** Several lines: a note. */
    multiline?: boolean;
    /** A `<datalist>` id, for a field that suggests without restricting. */
    list?: string | undefined;
    inputmode?: InputHTMLAttributes['inputmode'];
    maxlength?: number | string | undefined;
    min?: string | undefined;
    max?: string | undefined;
    class?: HTMLAttributes['class'];
  }>(),
  {
    type: 'text',
    placeholder: undefined,
    optional: undefined,
    required: false,
    hint: undefined,
    error: undefined,
    disabled: false,
    multiline: false,
    list: undefined,
    inputmode: undefined,
    maxlength: undefined,
    min: undefined,
    max: undefined,
    class: '',
  },
);

const emit = defineEmits<{ 'update:modelValue': [value: string] }>();
const typed = (e: Event) =>
  emit('update:modelValue', (e.target as HTMLInputElement | HTMLTextAreaElement).value);
</script>

<template>
  <FormField
    data-slot="input-row"
    :label="props.label"
    :optional="props.optional"
    :required="props.required"
    :hint="props.hint"
    :error="props.error"
    :disabled="props.disabled"
    :class="props.class"
  >
    <template #default="{ control }">
      <textarea
        v-if="props.multiline"
        v-bind="control"
        data-slot="input-row-input"
        rows="2"
        :value="props.modelValue"
        :placeholder="props.placeholder"
        :maxlength="props.maxlength"
        :class="cn(FIELD_CONTROL, 'field-sizing-content max-h-48 min-h-11 resize-none')"
        @input="typed"
      />
      <!--
        An empty date on iOS has no height of its own and centres its value; in
        Safari on a computer it shows today's, so it is set as a placeholder.
      -->
      <input
        v-else
        v-bind="control"
        data-slot="input-row-input"
        :type="props.type"
        :value="props.modelValue"
        :placeholder="props.placeholder"
        :list="props.list"
        :inputmode="props.inputmode"
        :maxlength="props.maxlength"
        :min="props.min"
        :max="props.max"
        :class="
          cn(
            FIELD_CONTROL,
            'min-h-[1.375rem] [&::-webkit-date-and-time-value]:text-left',
            /* Chrome's calendar keeps its size, or with large text it covers the year. */
            '[&::-webkit-calendar-picker-indicator]:ms-0 [&::-webkit-calendar-picker-indicator]:size-[20px] [&::-webkit-calendar-picker-indicator]:p-0',
            props.type.startsWith('date') &&
              props.modelValue === '' &&
              'text-muted-foreground font-normal',
          )
        "
        @input="typed"
      />
    </template>
  </FormField>
</template>
