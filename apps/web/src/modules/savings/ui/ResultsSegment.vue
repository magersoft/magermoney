<script setup lang="ts">
/**
 * Итоги: the question the owner keeps the sheet for — how much was put aside,
 * month by month, and where the year is heading (spec §6, "Итоги"; decision 9).
 * The year on top, a bar per month under it, then every month there is.
 *
 * Everything here is derived on the device from the closed months, the
 * receipts of their windows and the rates of their days (`useMonthResults`).
 * Nothing is drawn until all of them are here: a sum with a missing month
 * counted as nothing would be a wrong sum, not a partial one. What a sum does
 * leave out on purpose — months the display currency cannot show, accounts
 * without a frozen rate — is named under it.
 */
import { computed } from 'vue';
import { useI18n } from 'vue-i18n';
import { RouterLink } from 'vue-router';
import { firstDayOf } from '@magermoney/domain';
import { Button, RouteError, Skeleton } from '@magermoney/ui';
import { useCurrencyRegistry } from '@/modules/currencies';
import { useDisplayCurrency } from '@/modules/rates';
import { useMonthResults } from '@/modules/snapshots';
import { formatMonthName, type DateLocale } from '@/shared/dates/format';
import ScreenNotice from '@/shared/layout/ScreenNotice.vue';
import { useReadRegion } from '@/shared/query/screen-state';
import { resultsView } from '../application/results-view';
import MonthList from './MonthList.vue';
import ResultsSummary from './ResultsSummary.vue';

const { t, locale } = useI18n();
const dateLocale = computed(() => locale.value as DateLocale);
const { results, summary, closable, isReady, isError, unpriced } = useMonthResults();
const registry = useCurrencyRegistry();
const { current } = useDisplayCurrency();
/* Offline on a new day the months are saved but their receipts are not: that waits, it did not fail. */
const { state, retry, retrying } = useReadRegion({
  ready: () => isReady.value,
  failed: () => isError.value,
});

const display = computed(() => registry.value.get(current.value).unwrapOr(null));
const view = computed(() =>
  summary.value && display.value ? resultsView(results.value, summary.value, display.value) : null,
);
const unpricedAccounts = computed(() => [
  ...new Set((view.value?.ofYear ?? []).flatMap((r) => unpriced(r).accounts)),
]);
const closeLabel = computed(() =>
  closable.value
    ? t('close.title', { month: formatMonthName(firstDayOf(closable.value), dateLocale.value) })
    : null,
);
const empty = computed(() => state.value === 'ready' && results.value.length === 0);
</script>

<template>
  <section class="flex flex-col gap-6" data-testid="results-segment">
    <div v-if="state === 'failed'" data-testid="results-error">
      <RouteError
        :title="t('results.segmentError.title')"
        :action-label="t(retrying ? 'readState.retrying' : 'results.error.retry')"
        :pending="retrying"
        @retry="retry"
      />
    </div>

    <div v-else-if="state === 'offline'" data-testid="results-offline">
      <ScreenNotice
        :title="t('results.offline.title')"
        :body="t('results.segmentOffline.body')"
        :action-label="t(retrying ? 'readState.retrying' : 'results.error.retry')"
        :pending="retrying"
        @action="retry"
      />
    </div>

    <div
      v-else-if="empty"
      class="mt-4 flex flex-col items-start gap-2 rounded-xl bg-surface p-5 shadow-card"
      data-testid="results-empty"
    >
      <p class="text-base font-semibold">
        {{ t('results.empty.title') }}
      </p>
      <p class="max-w-prose text-sm text-muted-foreground">
        {{ t('results.empty.body') }}
      </p>
      <Button v-if="closeLabel" as-child class="mt-2 min-h-11 rounded-xl px-4">
        <RouterLink :to="{ name: 'close-month' }">
          {{ closeLabel }}
        </RouterLink>
      </Button>
    </div>

    <template v-else-if="view && summary">
      <ResultsSummary
        :summary="summary"
        :slots="view.slots"
        :year-done="view.yearDone"
        :not-convertible="view.notConvertible"
        :unpriced-accounts="unpricedAccounts"
        :display-code="current"
      />
      <Button
        v-if="closeLabel"
        as-child
        variant="outline"
        class="min-h-11 rounded-xl"
        data-testid="results-close"
      >
        <RouterLink :to="{ name: 'close-month' }">
          {{ closeLabel }}
        </RouterLink>
      </Button>
      <MonthList :groups="view.groups" />
    </template>

    <div v-else class="flex flex-col gap-4">
      <Skeleton class="h-72 w-full rounded-xl" />
      <Skeleton class="h-40 w-full rounded-xl" />
    </div>
  </section>
</template>
