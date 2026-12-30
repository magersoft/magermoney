<script setup lang="ts">
/**
 * One month (`/results/:month`): where a close lands, where a retake starts,
 * and where a month from the list of Итоги opens (spec §6, "A month"). The
 * breakdown is the one the close previewed (`MonthBreakdown`), so the month
 * reads the same before and after it is frozen. Around it the screen names
 * what the figures leave out or moved: the accounts archived with money on
 * them, the receipts without a rate, the accounts without a frozen rate.
 *
 * A month from the sheet looks the same and carries the same small «из
 * таблицы» mark as in the list. It has its capital, its Saved and its
 * comment, and nothing else to show: the sheet kept no receipts and no rates.
 *
 * It opens with the answer, more or less and by how much, then the two bars
 * that say why, then the relief of all the months with this one lit. The moment
 * a month is closed it comes up into the relief and its bars out of zero
 * (`just-closed.ts`); any other day everything simply stands. Every figure is
 * on screen at once either way.
 *
 * The bar action is "Переснять" while this is the month that can still be
 * retaken (`retakeableSnapshot`, the API's own rule), and nothing otherwise.
 */
import { computed, onMounted, ref } from 'vue';
import { useHistoryWords } from './history-words';
import { useRoute, useRouter } from 'vue-router';
import {
  compareMonths,
  firstDayOf,
  monthKey,
  parseMonthKey,
  retakeableSnapshot,
  type YearMonth,
} from '@magermoney/domain';
import { CircleCheckIcon, RotateCcwIcon, TrendingDownIcon, TrendingUpIcon } from '@lucide/vue';
import {
  type AmountLocale,
  HeroAmount,
  RouteError,
  SkeletonHead,
  SkeletonRows,
  amountsHidden,
} from '@magermoney/ui';
import { useDisplayCurrency } from '@/modules/rates';
import {
  capitalTint,
  SNAPSHOTS_KEY,
  useCapitalHistory,
  useCapitalRelief,
  useMonthResults,
  useSnapshots,
} from '@/modules/snapshots';
import {
  formatDayAndMonth,
  formatMonth,
  formatMonthName,
  formatMonthNameStart,
  type DateLocale,
} from '@/shared/dates/format';
import ScreenNotice from '@/shared/layout/ScreenNotice.vue';
import { usePageAction, usePageTitle, usePageCurrencyNote } from '@/shared/layout/page-bar';
import { useReadRegion } from '@/shared/query/screen-state';
import { ReliefStage } from '@/shared/relief';
import { claimJustClosed } from '../application/just-closed';
import MonthBreakdown from './MonthBreakdown.vue';
import StoredNote from './StoredNote.vue';
import { useToday } from '@/shared/dates/today';

const route = useRoute();
const router = useRouter();
const { t, locale } = useHistoryWords();
const dateLocale = computed(() => locale.value as DateLocale);
const amountLocale = computed(() => locale.value as AmountLocale);
const today = useToday();

const month = computed(() => parseMonthKey(String(route.params.month)));
const snapshots = useSnapshots();
const { results, isReady, isError, savedAt, unpriced, left } = useMonthResults();
const { current: displayCode } = useDisplayCurrency();
/* Offline the months may be saved and their receipts not: that waits, it did not fail. */
const {
  state: read,
  retry,
  retrying,
  refreshFailed,
} = useReadRegion({
  ready: () => isReady.value,
  failed: () => isError.value,
});

const index = computed(() => {
  const m = month.value;
  return m ? results.value.findIndex((r) => compareMonths(r.month, m) === 0) : -1;
});
const result = computed(() => results.value[index.value] ?? null);
/* A month that was closed a moment ago may not be in the list yet. */
const { state: closes } = useReadRegion({
  keys: () => [SNAPSHOTS_KEY],
  has: () => result.value !== null,
});
const state = computed(() => (read.value === 'ready' ? closes.value : read.value));
const snapshot = computed(() => {
  const m = month.value;
  return m
    ? (snapshots.snapshots.value.find((s) => compareMonths(s.month, m) === 0) ?? null)
    : null;
});
usePageCurrencyNote(() =>
  snapshot.value?.kind === 'legacy'
    ? t('money.savedDisplay')
    : t('money.closedDisplay') + ' ' + t('annual.receiptRates'),
);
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
/** What the capital did over the month; nothing for the first one, or where it cannot be compared. */
const change = computed(() => {
  const r = result.value;
  if (!r?.saved || !r.capital || !before.value) return null;
  const amount = r.revaluation ? r.saved.add(r.revaluation)._unsafeUnwrap() : r.saved;
  const direction = amountsHidden()
    ? 'hidden'
    : amount.round().isZero()
      ? 'same'
      : amount.isNegative()
        ? 'less'
        : 'more';
  return { amount, direction } as const;
});
/* The months that are on record; now is not one of them, and this screen is not about now. */
const { history } = useCapitalHistory(snapshots);
const months = computed(() => (history.value ?? []).filter((m) => m.kind !== 'open'));
const { body, ends, ticks } = useCapitalRelief(
  () => months.value,
  () => result.value?.capital?.currency ?? null,
);
const place = computed(() => {
  const m = month.value;
  return m ? months.value.findIndex((x) => x.id === monthKey(m)) : -1;
});
const justClosed = month.value !== null && claimJustClosed(monthKey(month.value));
/* A live region speaks of what changes in it, so it opens empty and is filled a moment later. */
const closing = ref('');
onMounted(() => {
  if (!justClosed || !month.value) return;
  const name = formatMonthNameStart(firstDayOf(month.value), dateLocale.value);
  setTimeout(() => (closing.value = t('close.closed', { month: name })), 50);
});
const missed = computed(() =>
  result.value ? unpriced(result.value) : { accounts: [], inflows: [] },
);
const missing = computed(() => state.value === 'ready' && result.value === null);

const retakeable = computed(() => {
  const latest = retakeableSnapshot(snapshots.snapshots.value, today.value);
  const m = month.value;
  return latest && m && compareMonths(latest.month, m) === 0 ? latest : null;
});

/*
 * «Сентябрь 2026», "November 2026" are wider than the 120 px a centred title
 * has on a 360 px phone, so the bar names the month and the year stands over
 * the figures (the wide window's heading has both).
 */
usePageTitle(() =>
  month.value
    ? formatMonthNameStart(firstDayOf(month.value), dateLocale.value)
    : t('results.screenTitle'),
);
usePageAction(() => {
  const s = retakeable.value;
  if (!s) return null;
  return {
    label: t('close.retake'),
    icon: RotateCcwIcon,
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

    <StoredNote
      v-if="state === 'ready'"
      :saved-at="savedAt"
      :failed="refreshFailed"
      :pending="retrying"
      @retry="retry"
    />

    <div v-if="state === 'failed'" data-testid="month-error">
      <RouteError
        :title="t('results.error.title')"
        :action-label="t('results.error.retry')"
        :pending-label="t('readState.retrying')"
        :pending="retrying"
        @retry="retry"
      />
    </div>

    <div v-else-if="state === 'offline'" data-testid="month-offline">
      <ScreenNotice
        :title="t('results.offline.title')"
        :body="t('results.offline.body')"
        :action-label="t('results.error.retry')"
        :pending-label="t('readState.retrying')"
        :pending="retrying"
        @action="retry"
      />
    </div>

    <p
      v-else-if="missing || !month"
      class="text-sm text-muted-foreground"
      data-testid="month-missing"
    >
      {{ t('results.missing') }}
    </p>

    <div v-else-if="!result" class="flex flex-col gap-6">
      <SkeletonHead label :lines="2" />
      <SkeletonRows title />
    </div>

    <template v-else>
      <div v-if="justClosed" role="status" class="-mb-3 min-h-6" data-testid="month-just-closed">
        <p v-if="closing" class="flex items-center gap-2 text-base font-medium">
          <CircleCheckIcon aria-hidden="true" class="size-5 shrink-0 text-positive" />
          {{ closing }}
        </p>
      </div>
      <p
        v-else-if="month"
        class="-mb-3 flex items-center gap-2 text-sm text-muted-foreground"
        :class="result.kind !== 'legacy' && 'md:hidden'"
      >
        <span class="md:hidden" data-testid="month-year">{{ month.year }}</span>
        <span
          v-if="result.kind === 'legacy'"
          class="rounded-full border border-line px-2 py-px text-xs"
          data-testid="month-sheet"
          >{{ t('results.list.sheet') }}</span
        >
      </p>
      <p
        v-if="change"
        class="flex flex-wrap items-baseline gap-x-3 text-lg font-medium"
        data-testid="month-change"
        :data-direction="change.direction"
      >
        <i18n-t
          :keypath="`results.change.${change.direction}`"
          tag="span"
          class="w-full"
          scope="global"
        >
          <template #amount>
            <span
              class="flex items-center gap-2 leading-tight [--hero-size:2.5rem] lg:[--hero-size:4rem]"
              :class="{
                'text-positive': change.direction === 'more',
                'text-negative': change.direction === 'less',
              }"
            >
              <component
                :is="change.direction === 'more' ? TrendingUpIcon : TrendingDownIcon"
                v-if="change.direction !== 'hidden'"
                aria-hidden="true"
                class="size-8 shrink-0 lg:size-12"
              />
              <span class="min-w-0 flex-1">
                <HeroAmount
                  :amount="change.amount.round().amount.abs().toFixed()"
                  :code="change.amount.currency.code"
                  :scale="change.amount.currency.scale"
                  :locale="amountLocale"
                />
              </span>
            </span>
          </template>
        </i18n-t>
      </p>
      <MonthBreakdown
        :result="result"
        :before="before"
        :before-label="beforeLabel"
        :after-label="afterLabel"
        :unpriced-accounts="missed.accounts"
        :unpriced-inflows="missed.inflows"
        :left-accounts="left(result)"
        :display-code="displayCode"
        :arrive="justClosed"
        heading="h2"
        test-prefix="month"
      >
        <template v-if="place >= 0 && change" #picture>
          <ReliefStage
            fixed
            :body="body"
            :tint="capitalTint"
            :reading="place"
            :rise="justClosed"
            :ends="ends"
            :ticks="ticks"
            class="-mx-4 h-[200px] md:h-[260px] lg:h-[340px]"
          />
        </template>
      </MonthBreakdown>
      <section v-if="result.comment && !amountsHidden()" class="flex flex-col gap-2">
        <h2 class="text-base font-medium">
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
