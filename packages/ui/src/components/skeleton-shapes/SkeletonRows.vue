<script setup lang="ts">
/**
 * A list on its way, in the shape of `RowGroup` with its rows: the card, what a row begins
 * with, the name with a line under it, the amount. How many will come nobody knows, so
 * nothing real stands under it until they have: that would jump.
 */
import type { HTMLAttributes } from 'vue';
import { cn } from '../../lib/utils';
import { Skeleton } from '../ui/skeleton';
import SkeletonLine from './SkeletonLine.vue';

const props = withDefaults(
  defineProps<{
    rows?: number;
    /** The group has a heading over it. */
    title?: boolean;
    /** What a row begins with: a disc, or the day of a dated operation. */
    lead?: 'disc' | 'day' | undefined;
    /** Rows on the page itself, with no card. */
    plain?: boolean;
    class?: HTMLAttributes['class'];
  }>(),
  { rows: 3, lead: undefined, class: '' },
);
const NAMES = ['w-28', 'w-20', 'w-32', 'w-24'];
</script>

<template>
  <div
    aria-hidden="true"
    data-slot="skeleton-rows"
    :class="cn('flex w-full flex-col gap-2', props.class)"
  >
    <SkeletonLine v-if="props.title" class="mx-2 w-24" />
    <div class="flex flex-col" :class="props.plain ? '' : 'bg-surface shadow-card rounded-xl p-1'">
      <div
        v-for="i in props.rows"
        :key="i"
        class="flex min-h-14 items-center gap-x-[12px] py-2"
        :class="props.plain ? '' : 'px-[8px]'"
      >
        <Skeleton v-if="props.lead === 'disc'" class="size-9 shrink-0 rounded-full" />
        <Skeleton v-else-if="props.lead === 'day'" class="h-9 w-7 shrink-0" />
        <span class="flex min-w-0 flex-1 flex-col">
          <SkeletonLine :class="NAMES[(i - 1) % NAMES.length]" />
          <SkeletonLine size="xs" class="w-16" />
        </span>
        <SkeletonLine class="w-20" />
      </div>
    </div>
  </div>
</template>
