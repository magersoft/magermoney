<script setup lang="ts">
/** `RemainderRule` on its way, and as tall: what is left, the rule, the caption where it is drawn. */
import { Skeleton, SkeletonLine } from '@magermoney/ui';

const {
  captioned = false,
  rated = false,
  noted = false,
} = defineProps<{
  captioned?: boolean;
  /** The day of the rates comes under it: `RateNote`. */
  rated?: boolean;
  /** One more line comes under it. */
  noted?: boolean;
}>();
</script>

<template>
  <div class="@container" aria-hidden="true" data-testid="remainder-loading">
    <div class="flex flex-col gap-3">
      <span class="flex flex-col gap-x-2 @xs:flex-row @xs:items-center">
        <SkeletonLine class="h-[2.625rem] w-28" />
        <SkeletonLine class="w-36" />
      </span>
      <Skeleton class="h-2.5 w-full rounded-full" />
      <span v-if="captioned" class="flex flex-col *:h-[1.3125rem]">
        <SkeletonLine class="w-64" />
        <SkeletonLine class="w-24 @sm:hidden" />
      </span>
    </div>
    <SkeletonLine v-if="rated" class="h-7 w-44" />
    <SkeletonLine v-if="noted" class="mt-1 w-56" />
  </div>
</template>
