<script setup lang="ts">
/**
 * The year so far, in one card: how much was put aside since January, what a
 * month brings on average, where the capital lands by December — and under
 * them the year drawn as bars, so the three numbers and the months they come
 * from are read together.
 *
 * The sum is the one figure the eye should hit first, so it is the only large
 * one, and it is a change: signed and coloured (direction.md). The forecast is
 * a capital, so it stays ink, and it is worded as what it is — an estimate
 * built on the average (spec §13, "The forecast reads as a promise").
 *
 * What the sum leaves out is said under the card, never folded into it:
 * months whose Saved has the rate moves inside (counted, but marked — decision
 * 13), months the display currency cannot show, and accounts without a rate.
 */
import { computed } from 'vue';
import { useI18n } from 'vue-i18n';
import type { Money, SavingsSummary } from '@magermoney/domain';
import { AmountFigure, AmountLockup, amountsHidden, type AmountLocale } from '@magermoney/ui';
import type { ResultsSlot } from '../application/results-view';
import ResultsBars from './ResultsBars.vue';

const { summary } = defineProps<{
  summary: SavingsSummary;
  slots: readonly ResultsSlot[];
  yearDone: boolean;
  notConvertible: number;
  unpricedAccounts: readonly string[];
  displayCode: string;
}>();

const { t, locale } = useI18n();
const amountLocale = computed(() => locale.value as AmountLocale);
/** With one month in it that has the rate moves inside, the year is a change and not what was put aside. */
const named = computed(() => (summary.withRevaluation > 0 ? 'changed' : 'title'));
const barsTitle = computed(() => t(`results.bars.${named.value}`, { year: summary.year }));
const lockup = (m: Money) => ({
  amount: m.amount.toFixed(),
  code: m.currency.code,
  scale: m.currency.scale,
  locale: amountLocale.value,
});
</script>

<template>
  <div class="flex flex-col gap-3">
    <section
      class="flex flex-col gap-5 rounded-xl bg-surface p-4 shadow-card md:p-5"
      aria-labelledby="results-summary-title"
    >
      <div class="flex flex-col gap-1">
        <h3
          id="results-summary-title"
          class="text-sm font-medium text-muted-foreground"
          data-testid="results-year"
        >
          {{ t(`results.summary.${named}`, { year: summary.year }) }}
        </h3>
        <p data-testid="results-so-far">
          <AmountLockup
            v-if="summary.soFar"
            v-bind="lockup(summary.soFar)"
            variant="change"
            class="text-[28px] leading-[34px] tracking-[-0.01em]"
          />
          <span v-else-if="notConvertible > 0" class="text-base font-medium text-ink">
            {{ t('results.summary.notConvertible') }}
          </span>
          <span v-else class="block max-w-prose text-sm text-muted-foreground">
            {{ t('results.summary.none') }}
          </span>
        </p>
      </div>

      <dl v-if="summary.soFar" class="grid grid-cols-2 gap-4">
        <div class="flex min-w-0 flex-col gap-0.5">
          <dt class="text-xs text-muted-foreground">
            {{ t('results.summary.average') }}
          </dt>
          <dd data-testid="results-average">
            <AmountLockup
              v-if="summary.average"
              v-bind="lockup(summary.average)"
              variant="change"
              class="text-base"
            />
          </dd>
        </div>
        <div class="flex min-w-0 flex-col gap-0.5">
          <dt class="text-xs text-muted-foreground" data-testid="results-forecast-label">
            {{ yearDone ? t('results.summary.yearEnd') : t('results.summary.forecast') }}
          </dt>
          <dd data-testid="results-forecast" class="text-base text-ink">
            <template v-if="summary.forecast">
              <span v-if="!yearDone" class="me-0.5 font-semibold text-muted-foreground">≈</span>
              <AmountLockup v-bind="lockup(summary.forecast)" />
            </template>
            <span v-else class="text-sm text-muted-foreground">
              {{ t('results.summary.unknown') }}
            </span>
          </dd>
          <dd
            v-if="summary.forecast && !yearDone"
            class="text-xs text-muted-foreground"
            data-testid="results-forecast-hint"
          >
            {{
              t(named === 'title' ? 'results.summary.forecastHint' : 'results.summary.changeHint')
            }}
          </dd>
        </div>
      </dl>

      <!-- A column says its amount by standing there. The place left is as tall as the figure. -->
      <AmountFigure :label="barsTitle" class="h-37.5">
        <ResultsBars :slots="slots" :title="barsTitle" />
      </AmountFigure>
    </section>

    <div
      v-if="summary.withRevaluation > 0 || notConvertible > 0 || unpricedAccounts.length > 0"
      class="flex flex-col gap-1.5 px-2"
    >
      <p
        v-if="summary.withRevaluation > 0"
        class="flex items-center gap-2 text-xs text-muted-foreground"
      >
        <!-- The legend for the hatching: the same stripes, in the ink they are drawn in. -->
        <span
          v-if="!amountsHidden()"
          aria-hidden="true"
          class="size-3 shrink-0 rounded-[3px] bg-[repeating-linear-gradient(135deg,currentColor_0_1.5px,transparent_1.5px_4px)] text-ink shadow-[inset_0_0_0_1.5px_currentColor] forced-colors:text-[CanvasText] forced-colors:forced-color-adjust-none"
        />
        <span data-testid="results-with-rates">{{
          t('results.summary.withRates', { n: summary.withRevaluation }, summary.withRevaluation)
        }}</span>
      </p>
      <p
        v-if="notConvertible > 0"
        class="text-xs text-muted-foreground"
        data-testid="results-not-convertible"
      >
        {{
          t(
            'results.summary.notConvertibleMonths',
            { n: notConvertible, code: displayCode },
            notConvertible,
          )
        }}
      </p>
      <p
        v-if="unpricedAccounts.length > 0"
        class="text-xs text-warning"
        data-testid="results-unpriced"
      >
        {{ t('results.summary.unpriced', { names: unpricedAccounts.join(', ') }) }}
      </p>
    </div>
  </div>
</template>
