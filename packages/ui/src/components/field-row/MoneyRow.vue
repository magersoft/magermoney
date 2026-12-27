<script setup lang="ts">
/**
 * An amount in a form: `MoneyInput` in the shared shell. A number without its
 * currency is not an amount, so the currency stands beside it in a `FieldPair`
 * or, where it cannot be chosen, in the label.
 *
 * What is typed and is not an amount is this row's to say — `invalidText` — and
 * the form's to refuse: `invalid-change` has to block the save, because the
 * model still holds the last amount that was one.
 */
import { computed, ref } from 'vue';
import type { HTMLAttributes } from 'vue';
import { cn } from '../../lib/utils';
import MoneyInput from '../money-input/MoneyInput.vue';
import { amountsHidden } from '../../lib/amount-privacy';
import FormField from './FormField.vue';
import { FIELD_CONTROL } from './shell';

const props = withDefaults(
  defineProps<{
    label: string;
    /** The exact decimal string. */
    modelValue: string;
    scale: number;
    currency?: string | undefined;
    locale: 'ru' | 'en';
    /** What to say when the text is not an amount in this currency. */
    invalidText: string;
    allowNegative?: boolean;
    optional?: string | undefined;
    required?: boolean;
    hint?: string | undefined;
    error?: string | undefined;
    disabled?: boolean;
    class?: HTMLAttributes['class'];
  }>(),
  {
    currency: undefined,
    allowNegative: false,
    optional: undefined,
    required: false,
    hint: undefined,
    error: undefined,
    disabled: false,
    class: '',
  },
);
const emit = defineEmits<{
  'update:modelValue': [value: string];
  'invalid-change': [invalid: boolean];
}>();

const invalid = ref(false);
function judge(value: boolean) {
  invalid.value = value;
  emit('invalid-change', value);
}
/* Hidden, nothing is said of it: that it is missing, wrong or below zero is told by an error too. */
const error = computed(() => {
  if (amountsHidden()) return undefined;
  return invalid.value ? props.invalidText : props.error;
});
</script>

<template>
  <FormField
    data-slot="money-row"
    :label="props.label"
    :optional="props.optional"
    :required="props.required"
    :hint="props.hint"
    :error="error"
    :disabled="props.disabled"
    :class="props.class"
  >
    <template #default="{ control }">
      <MoneyInput
        v-bind="control"
        :model-value="props.modelValue"
        :scale="props.scale"
        :currency="props.currency"
        :locale="props.locale"
        :allow-negative="props.allowNegative"
        :class="cn(FIELD_CONTROL, 'h-auto rounded-none focus-visible:ring-0')"
        @update:model-value="emit('update:modelValue', $event)"
        @invalid-change="judge"
      />
    </template>
  </FormField>
</template>
