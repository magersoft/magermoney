<script setup lang="ts">
/**
 * A month of the list or of the table: its name, the sheet's mark, whether it
 * is the best of its year, what it leaves out, and its comment.
 *
 * Which month is the best says an amount, so hidden there is no such word.
 */
import { computed } from 'vue';
import { useI18n } from 'vue-i18n';
import { firstDayOf } from '@magermoney/domain';
import { amountsHidden } from '@magermoney/ui';
import { formatMonthNameStart, type DateLocale } from '@/shared/dates/format';
import type { MonthRow } from '../application/results-view';

const { row } = defineProps<{ row: MonthRow }>();
const { t, locale } = useI18n();
const name = computed(() =>
  formatMonthNameStart(firstDayOf(row.month), locale.value as DateLocale),
);
</script>

<template>
  <span class="flex min-w-0 flex-col gap-0.5">
    <!-- At 320 px a mark moves under the month rather than cutting it short. -->
    <span class="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-0.5">
      <span class="text-sm font-medium whitespace-nowrap" data-testid="results-month-name">{{
        name
      }}</span>
      <span
        v-if="row.kind === 'legacy'"
        class="shrink-0 rounded-full border border-line px-2 text-xs text-muted-foreground"
        data-testid="results-month-sheet"
        >{{ t('results.list.sheet') }}</span
      >
      <span
        v-if="row.best && !amountsHidden()"
        class="shrink-0 text-xs font-medium"
        data-testid="results-month-best"
        >{{ t('results.list.best') }}</span
      >
    </span>
    <span
      v-if="row.comment && !amountsHidden()"
      class="line-clamp-2 text-xs text-muted-foreground"
      >{{ row.comment }}</span
    >
    <span
      v-if="row.saved && row.unpriced.length > 0"
      class="text-xs text-warning"
      data-testid="results-month-unpriced"
      >{{ t('results.list.unpricedMonth') }}</span
    >
  </span>
</template>
