<script setup lang="ts">
/**
 * An amount field. Shows the number the way the locale writes it, emits the
 * exact decimal string, and never lets a float in between. Invalid text stays
 * in the field. Forms can block submission via invalid-change while the
 * last valid value in v-model no longer represents the draft.
 */
import { computed, ref, useTemplateRef, watch } from 'vue';
import { cn } from '../../lib/utils';
import HiddenField from '../hidden-field/HiddenField.vue';
import { useHiddenField } from '../hidden-field/use-hidden-field';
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

// Parse only human input. A stored decimal has no grouping or ambiguous
// separator and may contain harmless padding beyond the currency scale.
const draft = ref<string | null>(null);
const draftLocale = ref(props.locale);
const text = computed(
  () => draft.value ?? formatAmountInput(props.modelValue, props.locale, props.scale),
);
const parsed = computed(() =>
  draft.value === null
    ? props.modelValue
    : parseAmountInput(draft.value, props.scale, props.allowNegative, draftLocale.value),
);
const storedCurrency = ref(props.currency);
const amountEdited = ref(false);
const invalid = computed(() => {
  if (draft.value !== null) return parsed.value === null;
  if (!amountEdited.value && storedCurrency.value === props.currency) return false;
  const fraction = props.modelValue.split('.')[1] ?? '';
  const excess = fraction.slice(props.scale);
  return amountEdited.value ? excess.length > 0 : /[1-9]/.test(excess);
});
watch(invalid, (value) => emit('invalid-change', value), { immediate: true });

// Loading a record may replace the default currency and amount together.
// A later catalogue response changes the scale without changing the currency.
watch([() => props.modelValue, () => props.currency], ([value, code], [previous]) => {
  if (value !== previous) {
    if (draft.value !== null && parsed.value === value) return;
    draft.value = null;
    amountEdited.value = false;
    storedCurrency.value = code;
  } else if (!storedCurrency.value) {
    storedCurrency.value = code;
  }
});
watch(
  () => props.scale,
  () => {
    if (draft.value !== null && parsed.value !== null && parsed.value !== props.modelValue)
      emit('update:modelValue', parsed.value);
  },
);

function onInput(e: Event) {
  amountEdited.value = true;
  draftLocale.value = props.locale;
  draft.value = (e.target as HTMLInputElement).value;
  if (parsed.value !== null) emit('update:modelValue', parsed.value);
}

function onBlur() {
  if (!invalid.value) draft.value = null;
}

/** For a field that stays for the next record: what was typed for the last one goes, whether it was an amount or not. */
function forget() {
  draft.value = null;
  amountEdited.value = false;
  storedCurrency.value = props.currency;
}
defineExpose({ forget });

const { hidden, focus } = useHiddenField(useTemplateRef<HTMLElement>('field'));
const look = computed(() =>
  cn(
    'h-12 w-full rounded-lg border border-border bg-background px-3 text-2xl tabular outline-none transition-colors focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 aria-invalid:border-destructive aria-invalid:ring-destructive/20',
    props.class,
  ),
);
</script>

<template>
  <HiddenField v-if="hidden" ref="field" :class="look" :on-revealed="focus" />
  <input
    v-else
    ref="field"
    :value="text"
    type="text"
    inputmode="decimal"
    autocomplete="off"
    :aria-invalid="invalid ? 'true' : undefined"
    data-slot="money-input"
    :style="{ '--typed': text.length }"
    :class="look"
    @input="onInput"
    @blur="onBlur"
  />
</template>
