<script setup lang="ts">
/**
 * The answer to «Как идёт год?»: how much was put aside since January, and
 * what a month brings on average. A change, so signed and coloured
 * (direction.md). What there will be on the accounts is another question and
 * another block (`YearEnd`): beside this sum it read as the savings (C-7).
 */
import { computed } from 'vue';
import { useI18n } from 'vue-i18n';
import { AmountLockup, HeroAmount } from '@magermoney/ui';
import type { ResultsView } from '../application/results-view';
import { lockup } from './lockup';

const { view } = defineProps<{ view: ResultsView }>();
const { t, locale } = useI18n();
/** With one month in it that has the rate moves inside, the year is a change and not what was put aside. */
const named = computed(() => (view.withRates > 0 ? 'changed' : 'title'));
</script>

<template>
  <section class="flex min-w-0 flex-col" aria-labelledby="results-summary-title">
    <h2 id="results-summary-title" class="text-base font-medium" data-testid="results-year">
      {{ t(`results.summary.${named}`, { year: view.year }) }}
    </h2>
    <div
      class="flex min-h-11 items-center [--hero-size:2.5rem] lg:[--hero-size:3.5rem]"
      data-testid="results-so-far"
    >
      <HeroAmount v-if="view.soFar" v-bind="lockup(view.soFar, locale)" variant="change" />
      <span v-else-if="view.notConvertible > 0" class="text-base font-medium">
        {{ t('results.summary.notConvertible') }}
      </span>
      <span v-else class="block max-w-prose text-sm text-muted-foreground">
        {{ t('results.summary.none') }}
      </span>
    </div>
    <p v-if="view.average" class="flex flex-wrap items-baseline gap-x-2 text-sm">
      <span class="text-muted-foreground">{{ t('results.summary.average') }}</span>
      <AmountLockup
        v-bind="lockup(view.average, locale)"
        variant="change"
        class="text-base"
        data-testid="results-average"
      />
    </p>
  </section>
</template>
