<script setup lang="ts">
/**
 * What a month put aside as a short bar from the zero of the whole list: to
 * the right for more, to the left for less, on the scale of the columns above
 * (C-8). The amount stands beside it, so the bar is for the eye alone.
 *
 * Hidden, the room stays and nothing is in it, the zero included: where it
 * stands says whether any month took from the savings.
 */
import { computed } from 'vue';
import type { Money } from '@magermoney/domain';
import { amountsHidden } from '@magermoney/ui';
import { barOn, type SavedScale } from '../application/saved-scale';
import { HATCH, INK_KEPT } from './lockup';

const { scale, saved } = defineProps<{ scale: SavedScale; saved: Money; hatched: boolean }>();
const pct = (share: number) => `${(share * 100).toFixed(3)}%`;
/* A float to draw with, never to show (ADR 0001). */
const bar = computed(() => (amountsHidden() ? null : barOn(scale, saved.amount.toNumber())));
</script>

<template>
  <span aria-hidden="true" class="relative block h-2" data-slot="saved-bar">
    <template v-if="bar">
      <span
        v-if="bar.size > 0"
        class="absolute inset-y-0 min-w-0.5"
        :class="[
          INK_KEPT,
          bar.below ? 'rounded-s-[3px] text-negative' : 'rounded-e-[3px] text-positive',
          hatched ? HATCH : 'bg-current',
        ]"
        :style="{
          width: pct(bar.size),
          ...(bar.below ? { right: pct(1 - bar.zero) } : { left: pct(bar.zero) }),
        }"
        :data-below="bar.below"
      />
      <span class="absolute -inset-y-0.5 w-px bg-foreground/60" :style="{ left: pct(bar.zero) }" />
    </template>
  </span>
</template>
