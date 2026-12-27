<script setup lang="ts">
/**
 * The line under a field: its hint, or — in the hint's place — what is wrong.
 * One or the other, so that a field in error says one thing.
 */
const props = defineProps<{
  id: string;
  error?: string | undefined;
  hint?: string | undefined;
  /** The person is in the field as it goes wrong: nothing moves them to it, so it is read out. */
  spoken?: boolean;
}>();
</script>

<template>
  <!-- Red says something is wrong; only the words say what. -->
  <span
    v-if="props.error"
    :id="props.id"
    :role="props.spoken ? 'alert' : undefined"
    data-slot="field-row-error"
    class="text-destructive text-xs"
    >{{ props.error }}</span
  >
  <span
    v-else-if="props.hint"
    :id="props.id"
    data-slot="field-row-hint"
    class="text-muted-foreground text-xs"
    >{{ props.hint }}</span
  >
</template>
