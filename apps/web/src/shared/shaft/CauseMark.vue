<script setup lang="ts">
/**
 * What a figure is on the shaft: the colour of its piece and, for what the rates
 * did, the piece's cut edge as well, so the key is read without colour too.
 */
import type { ShaftTint } from './layout';

defineProps<{ tint: ShaftTint; knurled?: boolean }>();
</script>

<template>
  <span
    aria-hidden="true"
    class="inline-block h-7 w-2 shrink-0 rounded-xs"
    :class="knurled && 'cause-knurled'"
    :style="{ backgroundColor: `oklch(${tint.l} ${tint.c} ${tint.h})` }"
  />
</template>

<style scoped>
.cause-knurled {
  background-image: repeating-linear-gradient(rgb(0 0 0 / 0.35) 0 1px, transparent 1px 4px);
}
</style>
