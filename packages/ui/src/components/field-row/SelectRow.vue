<script setup lang="ts">
/**
 * A choice from a short list, over a native `<select>`: on a phone the
 * platform's own picker beats any sheet we could build, and it is the control a
 * test and an e2e run can actually drive. A long list that needs a search is a
 * `CurrencySelect` or a `CountrySelect`, in the same shell.
 */
import type { HTMLAttributes } from 'vue';
import { ChevronDownIcon } from '@lucide/vue';
import { cn } from '../../lib/utils';
import FormField from './FormField.vue';
import { FIELD_CONTROL } from './shell';

export interface SelectRowOption {
  value: string;
  label: string;
}

const props = withDefaults(
  defineProps<{
    label: string;
    modelValue: string;
    options: readonly SelectRowOption[];
    /** Stands in front of the list while nothing is chosen: «Выбрать». */
    placeholder?: string | undefined;
    optional?: string | undefined;
    required?: boolean;
    hint?: string | undefined;
    error?: string | undefined;
    disabled?: boolean;
    class?: HTMLAttributes['class'];
  }>(),
  {
    placeholder: undefined,
    optional: undefined,
    required: false,
    hint: undefined,
    error: undefined,
    disabled: false,
    class: '',
  },
);

const emit = defineEmits<{ 'update:modelValue': [value: string] }>();
</script>

<template>
  <FormField
    data-slot="select-row"
    :label="props.label"
    :optional="props.optional"
    :required="props.required"
    :hint="props.hint"
    :error="props.error"
    :disabled="props.disabled"
    :class="props.class"
  >
    <template #default="{ control }">
      <!-- The chevron lies over the select, not beside it, so a press on it opens the list too. -->
      <span class="relative flex items-center">
        <select
          v-bind="control"
          data-slot="select-row-select"
          :value="props.modelValue"
          :class="cn(FIELD_CONTROL, 'appearance-none truncate pr-6')"
          @change="emit('update:modelValue', ($event.target as HTMLSelectElement).value)"
        >
          <option v-if="props.placeholder" value="" disabled>
            {{ props.placeholder }}
          </option>
          <option v-for="option in props.options" :key="option.value" :value="option.value">
            {{ option.label }}
          </option>
        </select>
        <ChevronDownIcon
          v-if="!props.disabled"
          aria-hidden="true"
          class="text-muted-foreground pointer-events-none absolute right-0 size-5"
        />
      </span>
    </template>
  </FormField>
</template>
