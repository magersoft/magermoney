<script setup lang="ts">
/**
 * The field every form is made of: the shell, the label above the value, and
 * one line under it for a hint or an error. `InputRow`, `SelectRow`, `MoneyRow`
 * and `PercentRow` are this with a control inside; reach for it directly only
 * for a control none of them covers.
 *
 * It hands the control its attributes instead of guessing at them:
 *
 *   <FormField label="…" :error="…">
 *     <template #default="{ control }"><input v-bind="control" /></template>
 *   </FormField>
 *
 * What acts on the field but is not its value, a button that empties it, stands
 * in the `end` slot: at the edge of the row and out of the label's way.
 *
 * The label is tied by `for`, never wrapped around: a hint inside a label
 * becomes part of the control's name and is read out every time.
 *
 * A required field is the plain case and is told to a screen reader with
 * `aria-required`; the ones that may stay empty say so in words. The native
 * `required` is not set — its bubble speaks the browser's language and stops at
 * the first field, where the form has to mark all of them.
 */
import { computed, ref, useId, useTemplateRef, watch } from 'vue';
import type { HTMLAttributes } from 'vue';
import FieldNote from './FieldNote.vue';
import { fieldShell, type FieldControl } from './shell';

const props = withDefaults(
  defineProps<{
    /** What the field is: «Название». */
    label: string;
    /** The word for «may stay empty»: «необязательно». Leave out for a required field. */
    optional?: string | undefined;
    required?: boolean;
    /** What helps to fill it in, or why it is locked. */
    hint?: string | undefined;
    /** What is wrong and how to put it right, in the screen's words. */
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

const uid = useId();
const controlId = `${uid}-control`;
const noteId = `${uid}-note`;

const control = computed<FieldControl>(() => ({
  id: controlId,
  ...(props.disabled ? { disabled: true } : {}),
  ...(props.required ? { 'aria-required': 'true' } : {}),
  ...(props.error ? { 'aria-invalid': 'true' } : {}),
  ...(props.error || props.hint ? { 'aria-describedby': noteId } : {}),
}));

/* Before the note is drawn: an alert is read out for being put on the page as one. */
const shell = useTemplateRef<HTMLElement>('shell');
const spoken = ref(false);
watch(
  () => props.error,
  (error) => {
    spoken.value = Boolean(error && shell.value?.contains(document.activeElement));
  },
);

/* The whole row is the target: a press on its edge belongs to the control too. */
function press(event: MouseEvent) {
  const pressed = event.target as Element;
  if (pressed.closest('input, select, textarea, button, a, label')) return;
  (event.currentTarget as Element)
    .querySelector<HTMLElement>('input, select, textarea, button')
    ?.focus();
}
</script>

<template>
  <div
    ref="shell"
    data-slot="form-field"
    data-field-shell
    :data-invalid="props.error ? 'true' : undefined"
    :class="fieldShell(props, props.class)"
    @click="press"
  >
    <div class="flex min-w-0 flex-1 flex-col gap-0.5">
      <label
        :id="`${uid}-label`"
        :for="controlId"
        data-slot="field-row-label"
        class="text-muted-foreground text-xs"
        >{{ props.label }}<template v-if="props.optional">, {{ props.optional }}</template
        ><slot name="label"
      /></label>
      <slot :control="control" />
      <FieldNote :id="noteId" :error="props.error" :hint="props.hint" :spoken="spoken" />
    </div>
    <slot name="end" />
  </div>
</template>
