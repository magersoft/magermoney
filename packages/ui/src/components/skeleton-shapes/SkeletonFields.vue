<script setup lang="ts">
/** The fields of a form on their way, each with the edge and the two lines it will have. */
import SkeletonLine from './SkeletonLine.vue';

const props = withDefaults(defineProps<{ fields?: number }>(), { fields: 6 });
const NAMES = ['w-20', 'w-28', 'w-16'];
</script>

<template>
  <div aria-hidden="true" data-slot="skeleton-fields" class="flex w-full flex-col gap-2">
    <div
      v-for="i in props.fields"
      :key="i"
      class="border-line bg-surface flex min-h-14 flex-col justify-center rounded-lg border px-[12px] py-2"
    >
      <SkeletonLine size="xs" :class="NAMES[(i - 1) % NAMES.length]" />
      <SkeletonLine size="base" class="w-36" />
    </div>
  </div>
</template>
