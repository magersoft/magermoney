<script setup lang="ts">
/** `PaydayCalendar` on its way, and as tall: the dial, what there is a day, five weeks, the day. */
import { Skeleton, SkeletonLine } from '@magermoney/ui';
</script>

<template>
  <div
    class="@container flex flex-col gap-3 rounded-2xl bg-surface p-[min(1rem,16px)] shadow-card"
    aria-hidden="true"
    data-testid="dash-calendar-loading"
  >
    <div class="flex items-center gap-3">
      <Skeleton class="size-[84px] shrink-0 rounded-full" />
      <div class="flex min-w-0 flex-1 flex-col">
        <SkeletonLine size="base" class="w-40" />
        <!-- Where it is narrow, what is said beside the dial takes a line more, twice. -->
        <SkeletonLine size="base" class="w-20 @xs:hidden" />
        <SkeletonLine class="h-10 w-36" />
        <SkeletonLine class="w-44" />
        <SkeletonLine class="w-20 @xs:hidden" />
      </div>
    </div>
    <div class="-my-2 flex min-h-11 flex-col justify-center">
      <SkeletonLine class="w-full" />
      <SkeletonLine class="w-40" />
    </div>
    <div class="-mx-1 grid grid-cols-7 gap-1">
      <SkeletonLine v-for="d in 7" :key="d" size="xs" class="mx-auto w-5" />
      <span v-for="d in 35" :key="d" class="grid h-[46px] place-items-center">
        <Skeleton class="size-6 rounded-lg" />
      </span>
    </div>
    <div class="flex min-h-11 flex-col gap-1">
      <SkeletonLine class="w-20" />
      <SkeletonLine class="w-full" />
    </div>
  </div>
</template>
