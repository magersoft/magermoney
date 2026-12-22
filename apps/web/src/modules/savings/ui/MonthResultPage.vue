<script setup lang="ts">
/**
 * One closed month (`/results/:month`), at its minimum: where a close lands
 * and where a retake starts. The breakdown is the one the close previewed
 * (`MonthBreakdown`), so the month reads the same before and after it is
 * frozen. TASK-102 builds the rest of this screen — the sheet's mark, the
 * accounts that left, the receipts without a rate — on top of it.
 *
 * The bar action is "Переснять" while this is the month that can still be
 * retaken (`retakeableSnapshot`, the API's own rule), and nothing otherwise.
 */
import { computed } from 'vue';
import { useI18n } from 'vue-i18n';
import { useRoute, useRouter } from 'vue-router';
import {
  compareMonths,
  firstDayOf,
  parseMonthKey,
  retakeableSnapshot,
  type YearMonth,
} from '@magermoney/domain';
import { RouteError, Skeleton } from '@magermoney/ui';
import { todayIso } from '@/modules/rates';
import { useMonthResults, useSnapshots } from '@/modules/snapshots';
import {
  formatDayAndMonth,
  formatMonth,
  formatMonthName,
  formatMonthNameStart,
  type DateLocale,
} from '@/shared/dates/format';
import ScreenNotice from '@/shared/layout/ScreenNotice.vue';
import { usePageAction, usePageTitle } from '@/shared/layout/page-bar';
import { useScreenState } from '@/shared/query/screen-state';
import MonthBreakdown from './MonthBreakdown.vue';

const route = useRoute();
const router = useRouter();
const { t, locale } = useI18n();
const dateLocale = computed(() => locale.value as DateLocale);
const today = todayIso();

const month = computed(() => parseMonthKey(String(route.params.month)));
const snapshots = useSnapshots();
const { results, isReady, isError, refetch, unpriced } = useMonthResults();
/* Offline on a new day the months are saved but their receipts are not: that waits, it did not fail. */
const state = useScreenState({ ready: () => isReady.value, failed: () => isError.value });

const index = computed(() => {
  const m = month.value;
  return m ? results.value.findIndex((r) => compareMonths(r.month, m) === 0) : -1;
});
const result = computed(() => results.value[index.value] ?? null);
const snapshot = computed(() => {
  const m = month.value;
  return m
    ? (snapshots.snapshots.value.find((s) => compareMonths(s.month, m) === 0) ?? null)
    : null;
});
const previous = computed(() => {
  const m = month.value;
  return m
    ? (snapshots.snapshots.value.findLast((s) => compareMonths(s.month, m) < 0) ?? null)
    : null;
});
const before = computed(() => results.value[index.value - 1]?.capital ?? null);

/* A figure is named by the day it was taken, or a month from the sheet with no day by the month. */
const labelOf = (s: { month: YearMonth; takenOn: string | null } | null) => {
  if (!s) return '';
  if (s.takenOn)
    return t('results.closedOn', { date: formatDayAndMonth(s.takenOn, dateLocale.value) });
  return t('close.result.thenSheet', {
    month: formatMonthNameStart(firstDayOf(s.month), dateLocale.value),
  });
};
const beforeLabel = computed(() => labelOf(previous.value));
const afterLabel = computed(() => labelOf(snapshot.value));
const left = computed(() =>
  result.value ? unpriced(result.value) : { accounts: [], inflows: [] },
);
const missing = computed(() => state.value === 'ready' && result.value === null);

const retakeable = computed(() => {
  const latest = retakeableSnapshot(snapshots.snapshots.value, today);
  const m = month.value;
  return latest && m && compareMonths(latest.month, m) === 0 ? latest : null;
});

usePageTitle(() =>
  month.value ? formatMonth(firstDayOf(month.value), dateLocale.value) : t('results.screenTitle'),
);
usePageAction(() => {
  const s = retakeable.value;
  if (!s) return null;
  return {
    label: t('close.retake'),
    ariaLabel: t('close.retakeAria', {
      month: formatMonthName(firstDayOf(s.month), dateLocale.value),
    }),
    onSelect: () => void router.push({ name: 'close-month', query: { retake: s.id } }),
    testid: 'month-retake',
  };
});
</script>

<template>
  <section class="flex flex-col gap-5 pb-8">
    <h1 class="sr-only text-2xl font-semibold tracking-[-0.01em] md:not-sr-only">
      {{ month ? formatMonth(firstDayOf(month), dateLocale) : t('results.screenTitle') }}
    </h1>

    <div v-if="state === 'failed'" data-testid="month-error">
      <RouteError
        :title="t('results.error.title')"
        :action-label="t('results.error.retry')"
        @retry="refetch"
      />
    </div>

    <div v-else-if="state === 'offline'" data-testid="month-offline">
      <ScreenNotice
        :title="t('results.offline.title')"
        :body="t('results.offline.body')"
        :action-label="t('results.error.retry')"
        @action="refetch"
      />
    </div>

    <p
      v-else-if="missing || !month"
      class="text-sm text-muted-foreground"
      data-testid="month-missing"
    >
      {{ t('results.missing') }}
    </p>

    <Skeleton v-else-if="!result" class="h-56 w-full rounded-xl" />

    <template v-else>
      <MonthBreakdown
        :result="result"
        :before="before"
        :before-label="beforeLabel"
        :after-label="afterLabel"
        :unpriced-accounts="left.accounts"
        :unpriced-inflows="left.inflows"
        test-prefix="month"
      />
      <section v-if="result.comment" class="flex flex-col gap-2">
        <h2 class="px-2 text-sm font-medium text-muted-foreground">
          {{ t('results.comment') }}
        </h2>
        <p
          class="rounded-xl bg-surface px-4 py-3 text-sm whitespace-pre-line text-ink shadow-card"
          data-testid="month-comment"
        >
          {{ result.comment }}
        </p>
      </section>
    </template>
  </section>
</template>
