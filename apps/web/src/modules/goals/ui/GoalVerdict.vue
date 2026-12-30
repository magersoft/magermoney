<script setup lang="ts">
/**
 * The answer a goal is opened for, before any amount: whether it is on time
 * and what to do about it. The icon repeats the words, never says more.
 */
import { CircleCheckIcon, TriangleAlertIcon } from '@lucide/vue';
import { Skeleton } from '@magermoney/ui';
import type { GoalWords } from './goal-words';

const { words, size = 'md' } = defineProps<{ words: GoalWords; size?: 'sm' | 'md' | 'lg' }>();
const TEXT = {
  sm: 'text-sm',
  md: 'text-lg leading-snug @max-[12rem]:text-base',
  lg: 'text-xl leading-snug tracking-[-0.01em] @max-[12rem]:text-lg @max-[9rem]:text-base md:text-2xl',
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
        Enlarged on a narrow phone the icon takes a line of its own, the words the whole width, and
        the large size steps down, so that a line ends between words there too.
      -->
      <span class="min-w-0 flex-[1_1_8em] wrap-break-word">{{ words.verdict }}</span>
      <!-- The answer is a line longer than this, as a rule, and so is the advice: what is under them stays. -->
      <span
        v-if="words.pending"
        aria-hidden="true"
        class="flex h-[1lh] basis-full items-center"
        data-testid="goal-verdict-loading"
      >
        <Skeleton class="h-[0.65em] w-[8em]" />
      </span>
    </p>
    <p v-if="words.advice" class="text-pretty" :class="size === 'lg' ? 'text-base' : 'text-sm'">
      {{ words.advice }}
    </p>
    <span
      v-if="words.pending"
      aria-hidden="true"
      class="-mt-1 flex h-[1lh] items-center"
      :class="size === 'lg' ? 'text-base' : 'text-sm'"
    >
      <Skeleton class="h-[0.65em] w-[12em]" />
    </span>
  </div>
</template>
