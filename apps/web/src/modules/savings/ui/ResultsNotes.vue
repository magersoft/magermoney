<script setup lang="ts">
/**
 * What the year's sum has inside or leaves out, never folded into it: months
 * whose Saved has the rate moves inside (counted, but marked, decision 13),
 * months the display currency cannot show, and accounts without a rate.
 */
import { useI18n } from 'vue-i18n';
import { amountsHidden } from '@magermoney/ui';
import type { ResultsView } from '../application/results-view';
import { HATCH, INK_KEPT } from './lockup';

defineProps<{ view: ResultsView; unpricedAccounts: readonly string[]; displayCode: string }>();
const { t } = useI18n();
</script>

<template>
  <div
    v-if="view.withRates > 0 || view.notConvertible > 0 || unpricedAccounts.length > 0"
    class="flex flex-col gap-1.5 text-xs text-muted-foreground"
  >
    <p v-if="view.withRates > 0" class="flex items-center gap-2">
      <!-- The key to the hatching: the same stripes. -->
      <span
        v-if="!amountsHidden()"
        aria-hidden="true"
        class="size-3 shrink-0 rounded-[3px] text-ink"
        :class="[HATCH, INK_KEPT]"
      />
      <span data-testid="results-with-rates">{{
        t('results.summary.withRates', { n: view.withRates }, view.withRates)
      }}</span>
    </p>
    <p v-if="view.notConvertible > 0" data-testid="results-not-convertible">
      {{
        t(
          'results.summary.notConvertibleMonths',
          { n: view.notConvertible, code: displayCode },
          view.notConvertible,
        )
      }}
    </p>
    <p v-if="unpricedAccounts.length > 0" class="text-warning" data-testid="results-unpriced">
      {{ t('results.summary.unpriced', { names: unpricedAccounts.join(', ') }) }}
    </p>
  </div>
</template>
