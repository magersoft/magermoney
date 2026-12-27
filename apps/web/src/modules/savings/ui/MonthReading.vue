<script setup lang="ts">
/**
 * The month the year's columns are being read at: its name, its figure and
 * the way to its own screen. Every line keeps its height from month to month,
 * so nothing moves under the finger that is choosing.
 *
 * The buttons beside it are the ones every readable picture has: a slot of
 * the chart is 24 px wide on the narrowest phone, they are 44, and they go
 * on into the year before.
 */
import { computed } from 'vue';
import { useI18n } from 'vue-i18n';
import { RouterLink } from 'vue-router';
import { ChevronRightIcon } from '@lucide/vue';
import { firstDayOf, monthKey } from '@magermoney/domain';
import { HeroAmount, amountsHidden, hiddenAmountLabel } from '@magermoney/ui';
import {
  formatMonth,
  formatMonthName,
  formatMonthNameStart,
  type DateLocale,
} from '@/shared/dates/format';
import { formatOwnMoney, type MoneyLocale } from '@/shared/money/format';
import { MonthSteps } from '@/shared/relief';
import type { MonthRow } from '../application/results-view';
import { lockup } from './lockup';

const { month } = defineProps<{
  month: MonthRow;
  /** Its place among all the months on record, the oldest first. */
  at: number;
  count: number;
}>();
const emit = defineEmits<{ step: [at: number] }>();
const { t, locale } = useI18n();
const dateLocale = computed(() => locale.value as DateLocale);
const day = computed(() => firstDayOf(month.month));

const says = computed(() => {
  const what = !month.saved
    ? t(`results.list.${month.state}`)
    : amountsHidden()
      ? hiddenAmountLabel()
      : formatOwnMoney(month.saved, locale.value as MoneyLocale, { spoken: true });
  return t('results.reading.says', { month: formatMonth(day.value, dateLocale.value), what });
});
</script>

<template>
  <div class="flex flex-col" data-testid="results-reading">
    <div class="flex items-start justify-between gap-2">
      <div class="min-w-0 flex-1">
        <h3 class="flex min-h-5 flex-wrap items-center gap-x-2 gap-y-0.5 text-sm">
          <span class="font-medium" data-testid="results-reading-month">{{
            formatMonthNameStart(day, dateLocale)
          }}</span>
          <span
            v-if="month.kind === 'legacy'"
            class="rounded-full border border-line px-2 text-xs text-muted-foreground"
            data-testid="results-reading-sheet"
            >{{ t('results.list.sheet') }}</span
          >
          <span v-else-if="month.includesRevaluation" class="text-xs text-muted-foreground">{{
            t('results.bars.withRates')
          }}</span>
        </h3>
        <p
          class="flex min-h-6 flex-wrap items-baseline gap-x-2 text-lg leading-6 font-semibold [--hero-size:1.125rem]"
          data-testid="results-reading-amount"
        >
          <template v-if="month.saved">
            <HeroAmount v-bind="lockup(month.saved, locale)" variant="change" inline />
            <!-- What the figure is, by the word it has on every other screen. -->
            <span
              class="text-xs font-normal text-muted-foreground"
              data-testid="results-reading-what"
              >{{ t(`results.reading.${month.includesRevaluation ? 'withRates' : 'saved'}`) }}</span
            >
          </template>
          <span v-else class="text-base font-medium text-muted-foreground">{{
            t(`results.list.${month.state}`)
          }}</span>
        </p>
      </div>
      <MonthSteps
        v-if="count > 1"
        class="-me-3"
        :at="at"
        :count="count"
        :says="says"
        @read="emit('step', $event)"
      />
    </div>
    <RouterLink
      :to="{ name: 'month-result', params: { month: monthKey(month.month) } }"
      class="flex min-h-11 w-fit items-center gap-0.5 rounded-lg text-sm font-medium text-accent-foreground outline-offset-2 focus-visible:outline-2 focus-visible:outline-ring"
      data-testid="results-open-month"
    >
      {{ t('results.reading.open', { month: formatMonthName(day, dateLocale) }) }}
      <ChevronRightIcon aria-hidden="true" class="size-4" />
    </RouterLink>
  </div>
</template>
