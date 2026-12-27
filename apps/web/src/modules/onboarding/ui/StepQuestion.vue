<script setup lang="ts">
/** One step: its question, a line on what the answer is for, the answer, and the way on at the foot. */
defineProps<{ title: string; hint?: string }>();
defineSlots<{ default: () => unknown; foot: () => unknown }>();
</script>

<template>
  <div class="flex flex-col gap-6">
    <div class="flex flex-col gap-2">
      <h1
        class="text-[length:min(var(--text-2xl),17vw)] leading-tight font-semibold tracking-[-0.01em] text-balance"
      >
        {{ title }}
      </h1>
      <p v-if="hint" class="max-w-[60ch] text-[0.9375rem] leading-relaxed text-muted-foreground">
        {{ hint }}
      </p>
    </div>
    <slot />
    <div class="flex flex-col gap-2">
      <slot name="foot" />
    </div>
  </div>
</template>
