<script setup lang="ts">
/**
 * What is on the accounts when the year ends (C-7). It is a capital, so it is
 * ink and stands apart from what was put aside, under a name that says which
 * money it is, with the difference said in words beside it. An estimate is
 * called one and wears «≈»; a year that is over has what there was; and where
 * neither can be had the place says why instead of a figure.
 */
import { computed } from 'vue';
import { useI18n } from 'vue-i18n';
import { firstDayOf } from '@magermoney/domain';
import { HeroAmount } from '@magermoney/ui';
import { formatMonth, type DateLocale } from '@/shared/dates/format';
import type { YearEnd } from '../application/results-view';
import { lockup } from './lockup';

const { end, year } = defineProps<{ end: YearEnd; year: number; displayCode: string }>();
const { t, locale } = useI18n();

const title = computed(() => {
  if (end.kind === 'estimate') return t('results.end.estimate', { year });
  if (end.kind === 'none' || end.month.month === 12) return t('results.end.yearEnd', { year });
  return t('results.end.monthEnd', {
    month: formatMonth(firstDayOf(end.month), locale.value as DateLocale).toLocaleLowerCase(
      locale.value === 'ru' ? 'ru' : [],
    ),
  });
});
</script>

<template>
  <section
    class="flex min-w-0 flex-col gap-1 border-t border-line pt-4"
    aria-labelledby="results-end-title"
    data-testid="results-end"
    :data-kind="end.kind"
  >
    <h2 id="results-end-title" class="text-base font-medium" data-testid="results-end-title">
      {{ title }}
    </h2>
    <template v-if="end.kind !== 'none'">
      <p
        class="flex items-baseline gap-1 text-lg leading-6 [--hero-size:1.125rem]"
        data-testid="results-end-amount"
      >
        <span v-if="end.kind === 'estimate'" class="text-muted-foreground">≈</span>
        <HeroAmount v-bind="lockup(end.amount, locale)" inline />
      </p>
      <p class="max-w-prose text-sm text-muted-foreground" data-testid="results-end-hint">
        {{ t(end.kind === 'estimate' ? 'results.end.estimateHint' : 'results.end.actualHint') }}
      </p>
    </template>
    <p v-else class="max-w-prose text-sm text-muted-foreground" data-testid="results-end-none">
      {{ t(`results.end.${end.why}`, { code: displayCode }) }}
    </p>
  </section>
</template>
