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
 *
 * An empty date is drawn by each browser in its own way: Safari on a computer
 * writes today's in grey, which reads as a date that is set, an iPhone writes
 * nothing, Chrome a pattern. So the row says in words that there is none
 * (`emptyText`) and keeps the browser's drawing out of sight until a key is
 * pressed in the field. A press opens the browser's own picker, and a date that
 * may stay empty is taken away by its button (`clearLabel`).
 */
import { computed, nextTick, onBeforeUnmount, ref, useTemplateRef, watch } from 'vue';
import type { HTMLAttributes, InputHTMLAttributes } from 'vue';
import { XIcon } from '@lucide/vue';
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
    /** What stands in a date that is empty: «Не указано». */
    emptyText?: string | undefined;
    /** The name of the button that empties a date, drawn when it is `optional`. */
    clearLabel?: string | undefined;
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
    emptyText: undefined,
    clearLabel: undefined,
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

const input = useTemplateRef<HTMLInputElement>('input');
const isDate = computed(() => props.type.startsWith('date'));
const empty = computed(
  () => isDate.value && Boolean(props.emptyText) && props.modelValue === '' && !unfinished.value,
);
/** Keys are going into the parts of the date, so they have to be seen, empty or not. */
const writing = ref(false);
const resting = computed(() => empty.value && !writing.value);
/*
 * Tab is seen on its way up: on its way down it belongs to the field being left.
 * Escape shuts the picker and writes nothing.
 */
function pressed(e: KeyboardEvent) {
  if (e.key === 'Escape') return;
  if ((e.key === 'Tab') === (e.type === 'keyup')) writing.value = true;
}
function left(e: Event) {
  settle(e);
  writing.value = false;
}

/** The press began on the words. A label's press comes twice, and opens one picker. */
let onWords = false;
function aim() {
  onWords = resting.value && !props.disabled;
}
function openPicker() {
  const wanted = onWords && resting.value;
  onWords = false;
  if (!wanted) return;
  input.value?.focus();
  try {
    input.value?.showPicker();
  } catch {
    /* Not every browser has it or allows it here. The field has the focus and can be written in. */
  }
}

const clearable = computed(
  () =>
    isDate.value &&
    Boolean(props.optional && props.clearLabel) &&
    props.modelValue !== '' &&
    !props.disabled,
);
/**
 * The button goes with the date, so the focus moves on. By touch it stops at the
 * field's edge: inside, it opens the picker, and iOS writes today's date the
 * moment one opens over an empty field.
 */
function clear(e: MouseEvent) {
  emit('update:modelValue', '');
  if (!window.matchMedia?.('(pointer: coarse)').matches) return input.value?.focus();
  const edge = (e.currentTarget as Element).closest<HTMLElement>('[data-field-shell]');
  if (!edge) return;
  edge.tabIndex = -1;
  edge.focus();
}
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
    @pointerdown="aim"
    @click="openPicker"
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
      <!-- An empty date on iOS has no height of its own, and it centres its value. -->
      <div v-else class="relative flex min-w-0 items-center">
        <input
          ref="input"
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
          :aria-describedby="
            [empty && `${control.id}-empty`, control['aria-describedby']]
              .filter(Boolean)
              .join(' ') || undefined
          "
          :class="
            cn(
              FIELD_CONTROL,
              'min-h-[1.375rem] [&::-webkit-date-and-time-value]:text-left',
              /* Chrome's calendar keeps its size, or with large text it covers the year. */
              '[&::-webkit-calendar-picker-indicator]:ms-0 [&::-webkit-calendar-picker-indicator]:size-[20px] [&::-webkit-calendar-picker-indicator]:p-0',
              isDate &&
                props.modelValue === '' &&
                !unfinished &&
                'text-muted-foreground font-normal',
              /* Colour for the browsers that have no parts to a date, opacity for the parts. */
              resting
                ? 'text-transparent [&::-webkit-datetime-edit]:opacity-0'
                : /* What does not fit goes to a line of its own; the browser would cut it. */
                  '[&::-webkit-datetime-edit-fields-wrapper]:flex [&::-webkit-datetime-edit-fields-wrapper]:flex-wrap',
            )
          "
          @input="typed"
          @keydown="pressed"
          @keyup="
            pressed($event);
            keyed($event);
          "
          @blur="left"
          @invalid="settle"
        />
        <span
          v-if="empty"
          :id="`${control.id}-empty`"
          data-slot="input-row-empty"
          aria-hidden="true"
          :class="
            cn(
              'text-muted-foreground pointer-events-none absolute inset-x-0 truncate text-base',
              !resting && 'invisible',
            )
          "
          >{{ props.emptyText }}</span
        >
      </div>
    </template>
    <template v-if="clearable" #end>
      <button
        type="button"
        data-slot="input-row-clear"
        :aria-label="props.clearLabel"
        class="text-muted-foreground hover:text-ink focus-visible:outline-ring -my-[4px] -ms-[calc(0.75rem+6px)] -me-[12px] grid size-[44px] shrink-0 place-items-center rounded-full outline-offset-[-4px] focus-visible:outline-2"
        @click="clear"
      >
        <XIcon aria-hidden="true" class="size-[18px]" />
      </button>
    </template>
  </FormField>
</template>
