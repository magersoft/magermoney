<script setup lang="ts">
/**
 * A note in a form. Free text may hold a sum, so it is hidden with the amounts:
 * the row keeps its place and its label, and `HiddenField` stands where the
 * text was. The draft is the screen's and comes back with the focus.
 */
import { useId, useTemplateRef } from 'vue';
import HiddenField from '../hidden-field/HiddenField.vue';
import { useHiddenField } from '../hidden-field/use-hidden-field';
import InputRow from './InputRow.vue';

defineOptions({ inheritAttrs: false });
defineProps<{ label: string }>();
const text = defineModel<string>({ required: true });

const id = useId();
const row = useTemplateRef<HTMLElement>('row');
const { hidden, focus } = useHiddenField(() =>
  row.value?.querySelector<HTMLElement>('button, input, textarea'),
);
</script>

<template>
  <div ref="row" data-slot="note-row">
    <div
      v-if="hidden"
      class="bg-surface-sunken text-ink focus-within:outline-ring flex min-h-14 w-full flex-col justify-center gap-0.5 rounded-lg px-3 py-2 outline-offset-[-2px] focus-within:outline-2"
    >
      <label :for="id" class="text-muted-foreground text-xs">{{ label }}</label>
      <HiddenField :id="id" class="w-full text-sm font-medium outline-none" :on-revealed="focus" />
    </div>
    <InputRow v-else v-bind="$attrs" v-model="text" :label="label" />
  </div>
</template>
