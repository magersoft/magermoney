<script setup lang="ts">
/**
 * A yes-or-no answer in the shared shell: the question on the left, the switch
 * on the right, and the whole row turns it over.
 *
 * The question is written as the value is in its neighbours, not as a small
 * label, because here it is the thing being read: there is no value under it.
 */
import { useId } from 'vue';
import type { HTMLAttributes } from 'vue';
import { Switch } from '../ui/switch';
import FieldNote from './FieldNote.vue';
import { fieldShell } from './shell';

const model = defineModel<boolean>({ required: true });
const props = withDefaults(
  defineProps<{
    label: string;
    hint?: string | undefined;
    error?: string | undefined;
    disabled?: boolean;
    class?: HTMLAttributes['class'];
  }>(),
  { hint: undefined, error: undefined, disabled: false, class: '' },
);

const uid = useId();
const switchId = `${uid}-control`;
const labelId = `${uid}-label`;
const noteId = `${uid}-note`;
const toggle = () => {
  if (!props.disabled) model.value = !model.value;
};
</script>

<template>
  <!-- `.self`: the label and the switch answer for themselves, the rest of the row through here. -->
  <div
    data-slot="switch-row"
    data-field-shell
    :data-invalid="props.error ? 'true' : undefined"
    :class="fieldShell(props, ['flex-wrap', props.class])"
    @click.self="toggle"
  >
    <!-- Never narrower than its longest word: with large text the switch goes under it. -->
    <label
      :for="switchId"
      class="flex max-w-full min-w-min flex-[1_1_0%] flex-col justify-center gap-0.5 self-stretch"
    >
      <span :id="labelId" class="text-base font-medium break-words">{{ props.label }}</span>
      <FieldNote :id="noteId" :error="props.error" :hint="props.hint" />
    </label>
    <Switch
      :id="switchId"
      v-model="model"
      :disabled="props.disabled"
      :aria-label="props.label"
      :aria-labelledby="labelId"
      :aria-invalid="props.error ? 'true' : undefined"
      :aria-describedby="props.error || props.hint ? noteId : undefined"
      class="after:hidden focus-visible:ring-0"
    />
  </div>
</template>
