<script setup lang="ts">
/** A line of text on its way: a bar in the room the line will have, so what is under it stays. */
import type { HTMLAttributes } from 'vue';
import { cn } from '../../lib/utils';
import { Skeleton } from '../ui/skeleton';

const props = withDefaults(
  defineProps<{ size?: 'xs' | 'sm' | 'base' | 'xl'; class?: HTMLAttributes['class'] }>(),
  { size: 'sm', class: 'w-32' },
);
const ROOM = { xs: 'h-4', sm: 'h-5', base: 'h-6', xl: 'h-7' };
</script>

<template>
  <span :class="cn('flex max-w-full min-w-0 items-center', ROOM[props.size], props.class)">
    <Skeleton class="h-[65%] w-full" />
  </span>
</template>
