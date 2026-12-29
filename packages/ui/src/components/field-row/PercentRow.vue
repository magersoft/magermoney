<script setup lang="ts">
/**
 * A rate in a form: `PercentInput` in the shared shell. As with `MoneyRow`, text
 * that is not a rate is said here and refused by the form on `invalid-change`.
 */
import { computed, ref } from 'vue';
import type { HTMLAttributes } from 'vue';
import PercentInput from '../percent-input/PercentInput.vue';
import { amountsHidden } from '../../lib/amount-privacy';
import FormField from './FormField.vue';

const props = withDefaults(
  defineProps<{
    label: string;
    /** The fraction: 15 % is "0.15". */
    modelValue: string;
    locale: 'ru' | 'en';
    /** What to say when the text is not a rate. */
    invalidText: string;
    optional?: string | undefined;
    required?: boolean;
    allowWhole?: boolean;
    hint?: string | undefined;
    error?: string | undefined;
    disabled?: boolean;
    class?: HTMLAttributes['class'];
  }>(),
  {
    optional: undefined,
    required: false,
    hint: undefined,
    error: undefined,
    disabled: false,
    class: '',
  },
);
const emit = defineEmits<{
  'update:modelValue': [fraction: string];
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
    data-slot="percent-row"
    :label="props.label"
    :optional="props.optional"
    :required="props.required"
    :hint="props.hint"
    :error="error"
    :disabled="props.disabled"
    :class="props.class"
  >
    <template #default="{ control }">
      <PercentInput
        v-bind="control"
        bare
        :allow-whole="props.allowWhole"
        :model-value="props.modelValue"
        :locale="props.locale"
        @update:model-value="emit('update:modelValue', $event)"
        @invalid-change="judge"
      />
    </template>
  </FormField>
</template>
