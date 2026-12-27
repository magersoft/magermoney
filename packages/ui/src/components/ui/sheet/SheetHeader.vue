<script setup lang="ts">
import type { HTMLAttributes } from 'vue';
import { cn } from '../../../lib/utils';

/* The room on the right is the cross's (`SheetContent`). */
const props = defineProps<{ class?: HTMLAttributes['class'] }>();
</script>

<template>
  <div data-slot="sheet-header" :class="cn('gap-0.5 p-4 pr-14 flex flex-col', props.class)">
    <slot />
  </div>
</template>
