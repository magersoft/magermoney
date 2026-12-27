<script setup lang="ts">
/**
 * Fields that belong together, 8px apart. With a `title` it is a named group,
 * for a form long enough to be read in parts; without one it is only the
 * spacing.
 */
const props = defineProps<{ title?: string }>();
</script>

<template>
  <fieldset v-if="props.title" class="flex min-w-0 flex-col gap-2">
    <legend class="mb-2 text-base font-medium">
      {{ props.title }}
    </legend>
    <slot />
  </fieldset>
  <div v-else class="flex flex-col gap-2">
    <slot />
  </div>
</template>
