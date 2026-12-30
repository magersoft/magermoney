<script setup lang="ts">
/**
 * Итоги: the question the owner keeps the sheet for, how the year is going:
 * how much was put aside, month by month (spec §6, "Итоги"; decision 9). One
 * year at a time, the year of the month being read, and that month is in the
 * address: it survives a visit to the month's own screen, a reload and a link.
 *
 * Everything here comes from the closed months alone (`useSavingsHistory`), so
 * it opens without a connection wherever it was opened before, and says from
 * when it is. What a sum leaves out on purpose is named under it.
 *
 * The year is drawn as plain columns and not as the relief. The relief shows
 * how much there is, and between two months of a year that is a few per cent
 * apart; the question here is how much was added, a figure with a sign that
 * starts from zero every month (docs/design/direction.md, «Итоги»). How much
 * there is, over all the years, is the block at the end, and that is a relief.
 */
import { computed, ref, watch } from 'vue';
import { useI18n } from 'vue-i18n';
import { RouterLink, useRoute, useRouter } from 'vue-router';
import { useMediaQuery } from '@vueuse/core';
import { firstDayOf, monthKey, parseMonthKey } from '@magermoney/domain';
import {
  AmountFigure,
  Button,
  RouteError,
  Skeleton,
  SkeletonHead,
  SkeletonRows,
  amountsHidden,
} from '@magermoney/ui';
import { ACCOUNTS_KEY, useAccounts } from '@/modules/accounts';
import { useInflows, useLegacyIncome } from '@/modules/income';
import { useCurrencyRegistry } from '@/modules/currencies';
import { useDisplayCurrency } from '@/modules/rates';
import {
  upcomingWords,
  useCapitalHistory,
  useClosableMonth,
  useSavingsHistory,
  useSnapshots,
} from '@/modules/snapshots';
import { formatMonthName, formatMonthNameStart, type DateLocale } from '@/shared/dates/format';
import ReadProblem from '@/shared/layout/ReadProblem.vue';
import ScreenNotice from '@/shared/layout/ScreenNotice.vue';
import type { MoneyLocale } from '@/shared/money/format';
import { hasReadProblem, useReadRegion } from '@/shared/query/screen-state';
import { scaleLabel } from '@/shared/relief';
import { usePageCurrencyNote } from '@/shared/layout/page-bar';
import { resultsView } from '../application/results-view';
import { savedScale } from '../application/saved-scale';
import CapitalHistoryBlock from './CapitalHistoryBlock.vue';
import MonthList from './MonthList.vue';
import MonthReading from './MonthReading.vue';
import MonthTable from './MonthTable.vue';
import ResultsBars from './ResultsBars.vue';
import ResultsNotes from './ResultsNotes.vue';
import ResultsSummary from './ResultsSummary.vue';
import StoredNote from './StoredNote.vue';
import YearEnd from './YearEnd.vue';
import { ChevronRightIcon } from '@lucide/vue';
import YearStrip from './YearStrip.vue';

const route = useRoute();
const router = useRouter();
const { t, locale } = useI18n();
const snapshots = useSnapshots();
usePageCurrencyNote(() => {
  const saved = snapshots.snapshots.value.some((s) => s.kind === 'legacy');
  const closed = snapshots.snapshots.value.some((s) => s.kind === 'closed');
  if (!saved) return t('money.closedDisplay');
  if (!closed) return t('money.savedDisplay');
  return t('money.closedDisplay') + ' ' + t('money.savedDisplay');
});
const { months, isReady, savedAt, namesOf } = useSavingsHistory(snapshots);
const { closable, upcoming } = useClosableMonth(snapshots);
const { history: capital } = useCapitalHistory(snapshots);
const { dtos, isLoaded } = useInflows({});
const { data: legacy } = useLegacyIncome();
const since = computed(() => {
  if (!legacy.value || !isLoaded.value) return null;
  const dates = [...legacy.value.map((m) => m.month), ...dtos.value.map((f) => f.receivedOn)];
  return dates.sort()[0]?.slice(0, 4);
});
const registry = useCurrencyRegistry();
const { current } = useDisplayCurrency();
const wide = useMediaQuery('(min-width: 64rem)');
/** The table also stands on the receipts, a second answer with an age of its own. */
const tableSavedAt = ref<number | null>(null);
const storedAt = computed(() =>
  wide.value && savedAt.value !== null && tableSavedAt.value !== null
    ? Math.min(savedAt.value, tableSavedAt.value)
    : savedAt.value,
);
const { state, retry, retrying, refreshFailed } = useReadRegion({
  ready: () => isReady.value,
  failed: () => snapshots.isError.value,
});

/** Read at once and written to the address after: what is said and shown of a month cannot wait for the router. */
const asked = ref(String(route.query.month ?? ''));
watch(
  () => route.query.month,
  (month) => (asked.value = String(month ?? '')),
);

const display = computed(() => registry.value.get(current.value).unwrapOr(null));
const view = computed(() =>
  display.value ? resultsView(months.value, display.value, parseMonthKey(asked.value)) : null,
);
const unpricedAccounts = computed(() => namesOf(view.value?.unpriced ?? []));

/* Floats from here on, for drawing only (ADR 0001). */
const drawn = (of: readonly { saved: { amount: { toNumber(): number } } | null }[]) =>
  of.flatMap((m) => (m.saved ? [m.saved.amount.toNumber()] : []));
const scale = computed(() => savedScale(drawn(months.value), drawn(view.value?.rows ?? [])));
const ends = computed(() => {
  const { up, down } = scale.value;
  const end = (v: number) =>
    v === 0 ? '' : scaleLabel(v, display.value, locale.value as MoneyLocale, true);
  return { up: end(up), down: end(-down) };
});
/** Said once over the list, whose bars are on the same scale. */
const reach = computed(() => {
  const { up, down } = scale.value;
  if (amountsHidden() || up + down === 0) return '';
  /* The sign stays with its amount where the line breaks. */
  const whole = (end: string) => end.replace(/^[+−]/, '$&\uFEFF') || '0';
  return t('results.list.scale', { less: whole(ends.value.down), more: whole(ends.value.up) });
});

const barsTitle = computed(() =>
  view.value ? t(`results.bars.${view.value.named}`, { year: view.value.year }) : '',
);
const listTitle = computed(() =>
  view.value ? t('results.list.months', { year: view.value.year }) : '',
);
const { accounts, isLoaded: accountsLoaded } = useAccounts();
const {
  state: accountsState,
  retry: accountsRetry,
  retrying: accountsRetrying,
} = useReadRegion({ keys: () => [ACCOUNTS_KEY] });
const action = computed(() => {
  if (!accountsLoaded.value) return null;
  if (!accounts.value.some((a) => a.archivedAt === null))
    return {
      route: 'account-new',
      label: t(accounts.value.length ? 'accounts.empty.cta' : 'readState.firstAccountAction'),
      why: '',
    };
  if (!closable.value) return null;
  const day = firstDayOf(closable.value);
  const dates = locale.value as DateLocale;
  return {
    route: 'close-month',
    label: t('close.title', { month: formatMonthName(day, dates) }),
    why: t('results.closeWhy', { month: formatMonthNameStart(day, dates) }),
  };
});
/** In the place of the button, for who looks for it before the month is over. */
const opens = computed(() =>
  accountsLoaded.value && !action.value && upcoming.value
    ? t('close.opens', upcomingWords(upcoming.value, locale.value as DateLocale))
    : '',
);

const at = computed(() => months.value.findIndex((m) => m.month === view.value?.month.month));
function read(month: string) {
  asked.value = month;
  void router.replace({ name: 'savings', query: { tab: 'results', month } });
}
function step(to: number) {
  const month = months.value[to];
  if (month) read(monthKey(month.month));
}
function openYear(year: number) {
  const latest = months.value.findLast((m) => m.month.year === year);
  if (latest) read(monthKey(latest.month));
}
</script>

<template>
  <section
    class="flex flex-col gap-5 [@media(max-height:40rem)]:gap-2"
    data-testid="results-segment"
  >
    <RouterLink
      to="/results/income"
      data-testid="income-link"
      class="flex items-center justify-between gap-2 rounded-xl bg-surface px-4 py-3 shadow-card hover:bg-surface-raised [@media(max-height:40rem)]:py-2.5"
    >
      <span>
        <span class="font-medium text-accent-foreground">{{ t('results.income.title') }}</span>
        <span class="block text-sm text-muted-foreground [@media(max-height:40rem)]:sr-only">{{
          since ? t('results.income.since', { year: since }) : t('results.income.entry')
        }}</span>
      </span>
      <ChevronRightIcon class="size-5 shrink-0 text-muted-foreground" aria-hidden="true" />
    </RouterLink>
    <ReadProblem
      v-if="state === 'ready' && hasReadProblem(accountsState)"
      data-testid="results-accounts-error"
      :state="accountsState"
      :title="t('accounts.error.title')"
      :pending="accountsRetrying"
      @retry="accountsRetry"
    />
    <StoredNote
      v-if="state === 'ready'"
      :saved-at="storedAt"
      :failed="refreshFailed"
      :pending="retrying"
      @retry="retry"
    />

    <div v-if="state === 'failed'" data-testid="results-error">
      <RouteError
        :title="t('results.segmentError.title')"
        :action-label="t('results.error.retry')"
        :pending-label="t('readState.retrying')"
        :pending="retrying"
        @retry="retry"
      />
    </div>

    <div v-else-if="state === 'offline'" data-testid="results-offline">
      <ScreenNotice
        :title="t('results.offline.title')"
        :body="t('results.segmentOffline.body')"
        :action-label="t('results.error.retry')"
        :pending-label="t('readState.retrying')"
        :pending="retrying"
        @action="retry"
      />
    </div>

    <div
      v-else-if="state === 'ready' && months.length === 0"
      class="flex flex-col items-start gap-2 rounded-xl bg-surface p-5 shadow-card"
      data-testid="results-empty"
    >
      <p class="text-base font-semibold">
        {{ t('results.empty.title') }}
      </p>
      <p v-if="action?.route === 'close-month'" class="max-w-prose text-sm text-muted-foreground">
        {{ t('results.empty.body') }}
      </p>
      <Button
        v-if="action"
        as-child
        class="mt-2 h-auto min-h-11 max-w-full text-center whitespace-normal rounded-xl px-4"
      >
        <RouterLink
          :to="{ name: action.route }"
          :data-testid="action.route === 'close-month' ? 'results-close' : 'results-add-account'"
        >
          {{ action.label }}
        </RouterLink>
      </Button>
    </div>

    <template v-else-if="view">
      <YearStrip
        v-if="view.years.length > 1"
        :years="view.years"
        :year="view.year"
        @select="openYear"
      />

      <!-- One column on a phone, in the order of the question; the picture beside the words on a wide window. -->
      <div
        class="grid grid-cols-[minmax(0,1fr)] gap-x-12 gap-y-5 [@media(max-height:40rem)]:gap-y-2 lg:grid-cols-[min(24rem,45%)_minmax(0,1fr)] lg:grid-rows-[auto_auto_auto_1fr]"
      >
        <ResultsSummary :view="view" />

        <!-- Once a month, and the year goes no further without it: over the picture, in the first screen of any phone. -->
        <div v-if="action" class="flex flex-col gap-2 lg:items-start">
          <p v-if="action.why" class="text-sm" data-testid="results-close-why">
            {{ action.why }}
          </p>
          <Button as-child class="min-h-11 rounded-xl px-4">
            <RouterLink
              :to="{ name: action.route }"
              :data-testid="
                action.route === 'close-month' ? 'results-close' : 'results-add-account'
              "
            >
              {{ action.label }}
            </RouterLink>
          </Button>
        </div>

        <p
          v-else-if="opens"
          class="text-sm text-muted-foreground"
          data-testid="results-close-opens"
        >
          {{ opens }}
        </p>

        <section
          class="flex min-w-0 flex-col gap-1 lg:col-start-2 lg:row-span-4 lg:row-start-1"
          :aria-label="barsTitle"
        >
          <MonthReading :month="view.month" :at="at" :count="months.length" @step="step" />
          <!-- A column says its amount by standing there. The place left is as tall as the figure. -->
          <AmountFigure :label="barsTitle" class="h-50 md:h-66">
            <ResultsBars
              :key="view.year"
              :slots="view.slots"
              :scale="scale"
              :ends="ends"
              :selected="monthKey(view.month.month)"
              :title="barsTitle"
              @select="read"
            />
          </AmountFigure>
        </section>

        <ResultsNotes :view="view" :unpriced-accounts="unpricedAccounts" :display-code="current" />

        <YearEnd :end="view.end" :year="view.year" :display-code="current" />
      </div>

      <section class="flex flex-col gap-2" aria-labelledby="results-months-title">
        <div class="flex flex-wrap items-baseline justify-between gap-x-3 px-2 lg:px-0">
          <h2 id="results-months-title" class="text-base font-medium">
            {{ listTitle }}
          </h2>
          <p
            class="min-h-4 text-xs text-muted-foreground tabular-nums"
            data-testid="results-list-scale"
          >
            {{ reach }}
          </p>
        </div>
        <MonthTable
          v-if="wide"
          :rows="view.rows"
          :scale="scale"
          :title="listTitle"
          :named="view.named"
          @saved-at="tableSavedAt = $event"
        />
        <MonthList v-else :rows="view.rows" :scale="scale" :title="listTitle" />
      </section>
    </template>

    <!-- The years, what the year has put aside, its months as bars, then as rows. -->
    <div v-else class="flex flex-col gap-5">
      <div class="flex gap-3" aria-hidden="true">
        <Skeleton class="h-14 w-24 rounded-xl" />
        <Skeleton class="h-14 w-24 rounded-xl" />
      </div>
      <SkeletonHead label class="[--hero-size:2.75rem]" />
      <Skeleton class="h-50 w-full rounded-xl md:h-66" aria-hidden="true" />
      <SkeletonRows title />
    </div>

    <template v-if="state === 'ready' && view">
      <!-- Last, so whatever it still waits for moves nothing when it comes. -->
      <CapitalHistoryBlock
        v-if="capital"
        :history="capital"
        :sought="route.hash === '#years'"
        @arrived="router.replace({ name: 'savings', query: route.query })"
      />
    </template>
  </section>
</template>
