<script setup lang="ts">
/**
 * An amount field. Shows the number the way the locale writes it, emits the
 * exact decimal string, and never lets a float in between. Invalid text stays
 * in the field. Forms can block submission via invalid-change while the
 * last valid value in v-model no longer represents the draft.
 */
import { computed, ref, watch } from 'vue';
import { cn } from '../../lib/utils';
import { formatAmountInput, parseAmountInput } from './parse';

const props = withDefaults(
  defineProps<{
    modelValue: string;
    scale: number;
    currency?: string;
    locale: 'ru' | 'en';
    allowNegative?: boolean;
    class?: string;
  }>(),
  { currency: undefined, allowNegative: false, class: '' },
);
const emit = defineEmits<{
  'update:modelValue': [value: string];
  'invalid-change': [invalid: boolean];
}>();

// Only parse user text or the exact model. Group separators in the formatted
// display (especially English commas) are not decimal input.
const draft = ref<string | null>(null);
const text = computed(() => draft.value ?? formatAmountInput(props.modelValue, props.locale));
const parsed = computed(() =>
  parseAmountInput(draft.value ?? props.modelValue, props.scale, props.allowNegative),
);
// Old records can contain finer fractions. Only a new draft or a currency
// switch needs validation, even when two currencies share the same scale.
const edited = ref(false);
const invalid = computed(() => edited.value && parsed.value === null);
watch(invalid, (value) => emit('invalid-change', value), { immediate: true });

watch(
  () => props.currency ?? props.scale,
  (_, before) => {
    // An empty code means the form is still loading its account.
    if (before !== '') edited.value = true;
  },
);
watch(
  () => props.modelValue,
  (value) => {
    if (draft.value !== null && parsed.value === value) return;
    draft.value = null;
    edited.value = false;
  },
);
watch(
  () => props.scale,
  () => {
    if (draft.value !== null && parsed.value !== null && parsed.value !== props.modelValue)
      emit('update:modelValue', parsed.value);
  },
);

function onInput(e: Event) {
  edited.value = true;
  draft.value = (e.target as HTMLInputElement).value;
  if (parsed.value !== null) emit('update:modelValue', parsed.value);
}

function onBlur() {
  if (!invalid.value) draft.value = null;
}
</script>

<template>
  <input
    :value="text"
    type="text"
    inputmode="decimal"
    autocomplete="off"
    :aria-invalid="invalid ? 'true' : undefined"
    data-slot="money-input"
    :class="
      cn(
        'h-12 w-full rounded-lg border border-border bg-background px-3 font-mono text-2xl tabular-nums outline-none transition-colors focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 aria-invalid:border-destructive aria-invalid:ring-destructive/20',
        props.class,
      )
    "
    @input="onInput"
    @blur="onBlur"
  />
</template>
