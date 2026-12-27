<script setup lang="ts">
/**
 * Two fields that are one answer, side by side: an amount and its currency, a
 * day and its month. Nothing else in a form stands two in a row.
 *
 * The first takes the room. They stand together from 320px, and when the text
 * is set at 200 % the second goes under the first instead of being cut off:
 * the widths are in `rem`, so they grow with the text they hold.
 */
</script>

<template>
  <div
    data-slot="field-pair"
    class="flex flex-wrap gap-2 *:min-w-0 *:first:flex-[2_1_9rem] *:last:flex-[1_1_7rem]"
  >
    <slot />
  </div>
</template>
