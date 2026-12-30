<script setup lang="ts">
/** A goal on its way: a card of the list, or the head of its own screen. */
import { Skeleton, SkeletonHead, SkeletonLine, SkeletonRows } from '@magermoney/ui';

defineProps<{ page?: boolean }>();
</script>

<template>
  <div v-if="page" class="flex flex-col gap-5" aria-hidden="true">
    <div class="flex flex-col gap-1">
      <SkeletonLine size="xl" class="w-72" />
      <SkeletonLine size="xl" class="w-40" />
      <SkeletonLine size="base" class="w-80" />
      <SkeletonLine size="base" class="w-48" />
    </div>
    <SkeletonHead label :lines="2" class="[--hero-size:2.75rem] lg:[--hero-size:4rem]" />
    <Skeleton class="h-[256px] w-full rounded-xl md:h-[316px]" />
    <SkeletonRows title :rows="2" />
  </div>
  <div v-else class="bg-surface shadow-card flex flex-col gap-3 rounded-xl p-4" aria-hidden="true">
    <span class="flex items-center gap-3">
      <Skeleton class="size-9 shrink-0 rounded-full" />
      <SkeletonLine size="base" class="w-36" />
    </span>
    <span class="flex flex-col gap-1">
      <SkeletonLine size="xl" class="w-64" />
      <SkeletonLine class="w-72" />
    </span>
    <span class="flex flex-col gap-2">
      <SkeletonLine size="base" class="w-52" />
      <Skeleton class="h-1 w-full rounded-full" />
    </span>
    <SkeletonLine class="w-40" />
  </div>
</template>
