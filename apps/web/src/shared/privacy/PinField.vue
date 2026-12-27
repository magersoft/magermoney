<script lang="ts">
export const PIN_LENGTH = 6;
</script>

<script setup lang="ts">
/**
 * Six digits. One real field lies over six wells that only draw it, so a reader
 * hears one field, and paste, Backspace and a phone's keyboard work by
 * themselves.
 *
 * The field is text, not a password: a browser offers to keep every password it
 * sees, and a PIN kept in the browser it guards is no PIN. The digits are never
 * drawn and never reach an attribute.
 */
import { computed, ref, useId, useTemplateRef, watch } from 'vue';

const value = defineModel<string>({ required: true });
const props = defineProps<{
  label: string;
  id?: string;
  /** For a reader only: how many digits, and what the last one does. */
  hint?: string;
  error?: string;
  /** Takes nothing for now and keeps the focus: `disabled` would drop the phone's keyboard. */
  held?: boolean;
}>();
const emit = defineEmits<{ complete: [pin: string] }>();

const own = useId();
const id = computed(() => props.id ?? own);
const input = useTemplateRef<HTMLInputElement>('input');
const focused = ref(false);
/** The well the next digit lands in. */
const next = computed(() => Math.min(value.value.length, PIN_LENGTH - 1));
const describedBy = computed(
  () =>
    [props.hint && `${id.value}-hint`, props.error && `${id.value}-error`]
      .filter(Boolean)
      .join(' ') || undefined,
);

// By hand: Vue's `:value` also writes the attribute, and the digits would be in the page's own text.
watch(
  [value, input],
  () => {
    if (input.value && input.value.value !== value.value) input.value.value = value.value;
  },
  { flush: 'post' },
);

function type() {
  const field = input.value!;
  const before = value.value;
  const typed = props.held ? before : field.value.replace(/\D/g, '').slice(0, PIN_LENGTH);
  if (field.value !== typed) field.value = typed;
  if (typed === before) return;
  value.value = typed;
  if (typed.length === PIN_LENGTH) emit('complete', typed);
}

/** The digits are not to be seen, so neither is a cursor between them: typing goes on at the end. */
function toEnd() {
  const field = input.value;
  if (field && field.selectionStart === field.selectionEnd)
    field.setSelectionRange(field.value.length, field.value.length);
}

defineExpose({ focus: () => input.value?.focus({ preventScroll: true }) });
</script>

<template>
  <div data-slot="pin-field">
    <label :for="id" class="text-sm font-medium">{{ label }}</label>
    <div class="relative mt-2">
      <div aria-hidden="true" class="grid grid-cols-6 gap-2">
        <span
          v-for="n in PIN_LENGTH"
          :key="n"
          :data-filled="n <= value.length"
          class="grid h-14 place-items-center rounded-lg border bg-surface transition-colors duration-150 dark:bg-input/30"
          :class="[
            error ? 'border-destructive' : 'border-input',
            focused &&
              !held &&
              n === next + 1 &&
              'ring-2 ring-ring ring-offset-2 ring-offset-background',
            held && 'opacity-50',
          ]"
        >
          <span
            v-if="n <= value.length"
            class="size-3 rounded-full bg-ink animate-in zoom-in-50 duration-150"
          />
        </span>
      </div>
      <input
        :id="id"
        ref="input"
        type="text"
        inputmode="numeric"
        autocomplete="off"
        autocapitalize="off"
        spellcheck="false"
        data-1p-ignore
        data-lpignore="true"
        :aria-describedby="describedBy"
        :aria-invalid="error ? true : undefined"
        :aria-disabled="held || undefined"
        class="absolute inset-0 size-full cursor-text text-base opacity-0"
        @input="type"
        @focus="
          focused = true;
          toEnd();
        "
        @blur="focused = false"
        @click="toEnd"
      />
    </div>
    <p v-if="hint" :id="`${id}-hint`" class="sr-only">
      {{ hint }}
    </p>
    <p v-if="error" :id="`${id}-error`" role="alert" class="mt-2 text-sm text-destructive">
      {{ error }}
    </p>
  </div>
</template>
