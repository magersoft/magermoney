<script setup lang="ts">
/**
 * The names of a change body's two places: where it ended then and where it ends
 * now. They stand back to back, each on the side away from the other, so they
 * never meet however short the way between them is. Goes in a stage's slot.
 */
import { computed } from 'vue';
import { changeMarks, type ChangeBody } from './layout';

const { body } = defineProps<{
  body: ChangeBody;
  /** The stage's own: a place on the body into px. */
  x: (at: number) => number;
  before: string;
  after: string;
}>();
const marks = computed(() => changeMarks(body));
/** It ends before the mark: there is less than there was. */
const shrunk = computed(() => marks.value.end < marks.value.mark);
</script>

<template>
  <div class="pointer-events-none absolute inset-0 text-xs">
    <span
      class="absolute top-0 whitespace-nowrap text-muted-foreground"
      :style="{ left: `${x(marks.mark)}px` }"
      :class="shrunk ? 'pl-1.5' : '-translate-x-full pr-1.5'"
      >{{ before }}</span
    >
    <span
      class="absolute top-0 whitespace-nowrap font-medium text-foreground"
      :style="{ left: `${x(marks.end)}px` }"
      :class="shrunk ? '-translate-x-full pr-1.5' : 'pl-1.5'"
      >{{ after }}</span
    >
  </div>
</template>
