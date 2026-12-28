<script setup lang="ts">
/** The one thing to do in a block of Home: a full-width button that names it, and what comes of it under the name. */
import type { Component } from 'vue';
import { RouterLink, type RouteLocationRaw } from 'vue-router';
import { ChevronRightIcon } from '@lucide/vue';

defineProps<{
  icon: Component;
  label: string;
  sub?: string | undefined;
  /** Where it leads; without it this is a button. */
  to?: RouteLocationRaw | undefined;
  disabled?: boolean;
}>();
</script>

<template>
  <!-- Where it is narrow the words take the room of the arrow, with large text of both pictures. -->
  <component
    :is="to ? RouterLink : 'button'"
    v-bind="to ? { to } : { type: 'button', disabled }"
    class="bg-primary text-primary-foreground focus-visible:outline-ring @container/action flex min-h-14 w-full items-center gap-3 rounded-xl px-[12px] py-3 text-start outline-offset-2 transition-transform duration-fast focus-visible:outline-2 active:scale-[0.98] motion-reduce:transition-none disabled:opacity-60"
  >
    <component :is="icon" aria-hidden="true" class="size-5 shrink-0 @max-[9rem]/action:hidden" />
    <span class="min-w-0 flex-1 hyphens-auto wrap-anywhere">
      <span class="block text-base font-medium">{{ label }}</span>
      <span v-if="sub" class="block text-sm">{{ sub }}</span>
    </span>
    <ChevronRightIcon aria-hidden="true" class="size-4 shrink-0 @max-[15rem]/action:hidden" />
  </component>
</template>
