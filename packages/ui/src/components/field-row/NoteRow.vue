<script setup lang="ts">
/**
 * A note in a form. Free text may hold a sum, so it is hidden with the amounts:
 * the row keeps its place, its label and its height, and `HiddenField` stands
 * where the text was. The draft is the screen's and comes back with the focus.
 */
import { useTemplateRef } from 'vue';
import HiddenField from '../hidden-field/HiddenField.vue';
import { useHiddenField } from '../hidden-field/use-hidden-field';
import FormField from './FormField.vue';
import InputRow from './InputRow.vue';
import { FIELD_CONTROL } from './shell';

const props = withDefaults(
  defineProps<{
    label: string;
    /** The word for «may stay empty»: «необязательно». */
    optional?: string | undefined;
    placeholder?: string | undefined;
    maxlength?: number | string | undefined;
    /** Several lines. */
    multiline?: boolean;
  }>(),
  { optional: undefined, placeholder: undefined, maxlength: undefined, multiline: false },
);
const text = defineModel<string>({ required: true });

const row = useTemplateRef<HTMLElement>('row');
const { hidden, focus } = useHiddenField(() =>
  row.value?.querySelector<HTMLElement>('button, input, textarea'),
);
</script>

<template>
  <div ref="row" data-slot="note-row">
    <FormField v-if="hidden" :label="props.label" :optional="props.optional">
      <template #default="{ control }">
        <HiddenField
          v-bind="control"
          :class="[FIELD_CONTROL, props.multiline ? 'min-h-11' : 'min-h-[1.375rem]']"
          :on-revealed="focus"
        />
      </template>
    </FormField>
    <InputRow v-else v-bind="props" v-model="text" />
  </div>
</template>
