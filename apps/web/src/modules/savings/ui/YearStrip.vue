<script setup lang="ts">
/**
 * Every year there is with what it put aside, and the one the screen is about.
 * One year needs no choosing, so there is no strip for it. On a phone ten
 * years go sideways, on a wide window they wrap: a mouse has no finger to
 * drag them with.
 */
import { nextTick, onMounted, useTemplateRef, watch } from 'vue';
import { useI18n } from 'vue-i18n';
import { AmountLockup } from '@magermoney/ui';
import type { YearTotal } from '../application/results-view';
import { lockup } from './lockup';

const { year } = defineProps<{ years: readonly YearTotal[]; year: number }>();
const emit = defineEmits<{ select: [year: number] }>();
const { t, locale } = useI18n();

const strip = useTemplateRef<HTMLElement>('strip');
/* The month's own buttons go from year to year, so the year can be out of sight when it is chosen. */
function show() {
  strip.value
    ?.querySelector('[aria-pressed=true]')
    ?.scrollIntoView?.({ block: 'nearest', inline: 'nearest' });
}
onMounted(show);
watch(
  () => year,
  () => void nextTick(show),
);
</script>

<template>
  <!-- `relative`: what is said for a screen reader is out of the flow, and has to scroll with the strip. -->
  <div
    ref="strip"
    role="group"
    :aria-label="t('results.years')"
    class="relative -mx-4 flex gap-1 overflow-x-auto scroll-px-4 px-4 pt-1 pb-2 [scrollbar-width:none] md:mx-0 md:flex-wrap md:overflow-visible md:px-0"
  >
    <button
      v-for="y in years"
      :key="y.year"
      type="button"
      :aria-pressed="y.year === year"
      class="flex min-h-14 shrink-0 flex-col items-start justify-center gap-0.5 rounded-lg px-3 py-1.5 text-start outline-offset-2 transition-colors duration-fast focus-visible:outline-2 focus-visible:outline-ring motion-reduce:transition-none"
      :class="
        y.year === year
          ? 'bg-surface-raised shadow-card ring-1 ring-card-edge'
          : 'hover:bg-foreground/5'
      "
      data-testid="results-year-choice"
      @click="emit('select', y.year)"
    >
      <span
        class="text-sm"
        :class="y.year === year ? 'font-semibold' : 'font-medium text-muted-foreground'"
        >{{ y.year }}</span
      >
      <span class="text-xs whitespace-nowrap">
        <AmountLockup
          v-if="y.total"
          v-bind="lockup(y.total, locale)"
          variant="change"
          data-testid="results-year-total"
        />
        <span v-else class="text-muted-foreground">{{
          t(y.partial > 0 ? 'results.list.notConvertible' : 'results.list.start')
        }}</span>
      </span>
      <span
        v-if="y.total && y.partial > 0"
        class="text-xs text-muted-foreground"
        data-testid="results-year-partial"
        >{{ t('results.list.partial', { n: y.partial }) }}</span
      >
      <span v-if="y.unpriced" class="text-xs text-warning" data-testid="results-year-unpriced">{{
        t('results.list.unpricedYear')
      }}</span>
    </button>
  </div>
</template>
