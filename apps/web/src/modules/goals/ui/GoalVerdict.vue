<script setup lang="ts">
/**
 * The answer a goal is opened for, before any amount: whether it is on time
 * and what to do about it. The icon repeats the words, never says more.
 */
import { CircleCheckIcon, TriangleAlertIcon } from '@lucide/vue';
import type { GoalWords } from './goal-words';

const { words, size = 'md' } = defineProps<{ words: GoalWords; size?: 'sm' | 'md' | 'lg' }>();
const TEXT = {
  sm: 'text-sm',
  md: 'text-lg leading-snug',
  lg: 'text-xl leading-snug tracking-[-0.01em] md:text-2xl',
};
const ICONS = { good: CircleCheckIcon, bad: TriangleAlertIcon, plain: null };
</script>

<template>
  <div class="@container flex flex-col gap-1" data-testid="goal-verdict" :data-tone="words.tone">
    <p class="flex flex-wrap items-start gap-x-2 font-semibold text-pretty" :class="TEXT[size]">
      <!-- As high as one line of the text, whatever its size, so the icon stands in the middle of the first. -->
      <span v-if="ICONS[words.tone]" class="flex h-[1lh] shrink-0 items-center">
        <component
          :is="ICONS[words.tone]"
          aria-hidden="true"
          class="size-[1.1em]"
          :class="words.tone === 'good' ? 'text-positive' : 'text-warning'"
        />
      </span>
      <!--
        Enlarged on a narrow phone the icon takes a line of its own, and the words the whole width.
        Only there may a word be cut, where it is wider than the line; anywhere else a line ends
        between words.
      -->
      <span class="min-w-0 flex-[1_1_8em] wrap-break-word @max-[12rem]:hyphens-auto">{{
        words.verdict
      }}</span>
    </p>
    <p v-if="words.advice" class="text-pretty" :class="size === 'lg' ? 'text-base' : 'text-sm'">
      {{ words.advice }}
    </p>
  </div>
</template>
