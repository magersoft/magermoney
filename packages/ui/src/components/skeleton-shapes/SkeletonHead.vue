<script setup lang="ts">
/** The figure a screen answers with, on its way: its name, `HeroAmount` and the lines under it. */
import type { HTMLAttributes } from 'vue';
import { cn } from '../../lib/utils';
import { Skeleton } from '../ui/skeleton';
import SkeletonLine from './SkeletonLine.vue';

const props = withDefaults(
  defineProps<{
    /** The figure is named over itself. */
    label?: boolean;
    /** Lines under it. */
    lines?: number;
    /** `--hero-size` of the figure it stands for goes here. */
    class?: HTMLAttributes['class'];
  }>(),
  { lines: 1, class: '' },
);
</script>

<template>
  <div
    aria-hidden="true"
    data-slot="skeleton-head"
    :class="cn('flex w-full flex-col', props.class)"
  >
    <SkeletonLine v-if="props.label" class="w-28" />
    <span class="flex h-[calc(var(--hero-size,3.5rem)*1.1)] items-center">
      <Skeleton class="h-[70%] w-56" />
    </span>
    <SkeletonLine v-for="i in props.lines" :key="i" :class="i % 2 ? 'w-48' : 'w-32'" />
  </div>
</template>
