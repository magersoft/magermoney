<script setup lang="ts">
/**
 * A field that is typed into: a name, a note, a date. The shell, the label and
 * the error are `FormField`'s; this puts an input inside it.
 *
 * A date can be left half written, and then its value is empty: saved as it is,
 * «no date» would replace the one that was there. As with `MoneyRow`, that is
 * this row's to say (`invalidText`) and the form's to refuse (`invalid-change`).
 * It is said on leaving the field or on a press of the button, not while the
 * person is on the way from the day to the year.
 */
import { computed, nextTick, onBeforeUnmount, ref, watch } from 'vue';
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
    /** What to say of a date left half written. */
    invalidText?: string | undefined;
    disabled?: boolean;
    /** Several lines: a note. */
    multiline?: boolean;
    /** A `<datalist>` id, for a field that suggests without restricting. */
    list?: string | undefined;
    inputmode?: InputHTMLAttributes['inputmode'];
    maxlength?: number | string | undefined;
    autocomplete?: string | undefined;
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
    invalidText: undefined,
    disabled: false,
    multiline: false,
    list: undefined,
    inputmode: undefined,
    maxlength: undefined,
    autocomplete: undefined,
    min: undefined,
    max: undefined,
    class: '',
  },
);

const emit = defineEmits<{
  'update:modelValue': [value: string];
  'invalid-change': [invalid: boolean];
}>();

const unfinished = ref(false);
function judge(value: boolean) {
  if (unfinished.value === value) return;
  unfinished.value = value;
  emit('invalid-change', value);
}
const halfWritten = (e: Event) => (e.target as HTMLInputElement).validity.badInput;
/* The person has moved on, or `askUnfinished` has asked: what is there is what is meant. */
const settle = (e: Event) => judge(halfWritten(e));
function putRight(e: Event) {
  if (!halfWritten(e)) judge(false);
}
/*
 * Chromium says nothing on `input` while the value stays empty, so the keys are
 * watched too: a form that follows its record has to know that the person is
 * writing here, or an answer from the server would write over them.
 */
function keyed(e: Event) {
  putRight(e);
  if (halfWritten(e)) emit('update:modelValue', '');
}
function typed(e: Event) {
  const control = e.target as HTMLInputElement | HTMLTextAreaElement;
  emit('update:modelValue', control.value);
  putRight(e);
  /* The screen may keep less than was typed, only the digits, and the same value draws nothing anew. */
  void nextTick(() => {
    if (control.value !== props.modelValue) control.value = props.modelValue;
  });
}
/* A value from outside replaces what was half written; a field that goes takes it along. */
watch(
  () => props.modelValue,
  (value) => {
    if (value !== '') judge(false);
  },
);
onBeforeUnmount(() => judge(false));

const error = computed(() => (unfinished.value && props.invalidText) || props.error);
</script>

<template>
  <FormField
    data-slot="input-row"
    :label="props.label"
    :optional="props.optional"
    :required="props.required"
    :hint="props.hint"
    :error="error"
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
        :autocomplete="props.autocomplete"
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
              !unfinished &&
              'text-muted-foreground font-normal',
          )
        "
        @input="typed"
        @keyup="keyed"
        @blur="settle"
        @invalid="settle"
      />
    </template>
  </FormField>
</template>
