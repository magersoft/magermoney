<script setup lang="ts">
/** One row of the lock's settings: what it is, how it stands, and its form right under it. */
import { useId } from 'vue';
import { ChevronDown } from '@lucide/vue';

defineProps<{ label: string; value?: string; danger?: boolean }>();
const open = defineModel<boolean>('open', { required: true });
const id = useId();
</script>

<template>
  <li>
    <button
      type="button"
      class="flex min-h-12 w-full items-center justify-between gap-3 rounded-lg px-3 py-2 text-start focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring"
      :aria-expanded="open"
      :aria-controls="id"
      @click="open = !open"
    >
      <span class="flex min-w-0 flex-1 flex-wrap items-baseline justify-between gap-x-3">
        <span class="text-sm font-medium" :class="danger && 'text-destructive'">{{ label }}</span>
        <span v-if="value" class="text-sm text-muted-foreground">{{ value }}</span>
      </span>
      <ChevronDown
        aria-hidden="true"
        class="size-4 shrink-0 text-muted-foreground transition-transform duration-150"
        :class="open && 'rotate-180'"
      />
    </button>
    <div v-if="open" :id="id" class="px-3 pt-2 pb-4">
      <slot />
    </div>
  </li>
</template>
