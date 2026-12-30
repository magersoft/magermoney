<script setup lang="ts">
/**
 * Home. A read model and nothing else (CONTEXT.md, Dashboard): every number is
 * derived on the client from what the other modules hold (ADR 0003).
 *
 * It answers in the order the questions are asked (docs/design/direction.md):
 * how much there is, how much of the month's plan is free, when the money comes
 * and goes, what the months put aside, where it lies. The capital month by
 * month is in Итоги, and only a line leads there.
 */
import { computed, onMounted, onBeforeUnmount, useTemplateRef } from 'vue';
import { useI18n } from 'vue-i18n';
import { Motion } from 'motion-v';
import { PullToRefresh, RouteError, Skeleton, listStagger, useToast } from '@magermoney/ui';
import { OldBalances, useAccounts } from '@/modules/accounts';
import { useAssets } from '@/modules/assets';
import { useExpenseCategories, useExpenses } from '@/modules/expenses';
import { useIncomeSources, useUnsavedInflow } from '@/modules/income';
import { RateNote, useRefreshRates } from '@/modules/rates';
import ScreenNotice from '@/shared/layout/ScreenNotice.vue';
import { useScreenRefresh } from '@/shared/query/use-screen-refresh';
import { useDashboard } from '../application/use-dashboard';
import CapitalTotalBlock from './CapitalTotalBlock.vue';
import CloseReminderBlock from './CloseReminderBlock.vue';
import AccountStrip from './AccountStrip.vue';
import CurrencyTiles from './CurrencyTiles.vue';
import HomeHeader from './HomeHeader.vue';
import HomeStart from './HomeStart.vue';
import PaydayCalendar from './PaydayCalendar.vue';
import PaydaySkeleton from './PaydaySkeleton.vue';
import SavedMonths from './SavedMonths.vue';
import VesselCard from './VesselCard.vue';
import VesselEmptyCard from './VesselEmptyCard.vue';
import { useToday } from '@/shared/dates/today';

const { t } = useI18n();
const { model, snapshots, receipts, empty, state, rateDate, reminder, retry, retrying } =
  useDashboard();
const today = useToday();

/** What the reasons under the vessel are told with. */
const { accounts } = useAccounts();
const { assets } = useAssets();
const { sources, dtos: sourceRows } = useIncomeSources();
const names = computed(
  () => new Map([...accounts.value, ...assets.value, ...sources.value].map((x) => [x.id, x.name])),
);
/** What the pictures of the charges are chosen by; the calendar does not wait for it. */
const { expenses } = useExpenses();
const { categories } = useExpenseCategories();
const categoryOf = computed(() => {
  const byId = new Map(categories.value.map((c) => [c.id, c.name]));
  return new Map(
    expenses.value.flatMap((e) => {
      const name = byId.get(e.categoryId);
      return name ? [[e.id, name] as const] : [];
    }),
  );
});
/*
 * One thing is asked for once: what the vessel has a button for is not a line
 * above it too.
 */
const why = computed(() =>
  model.value?.progress.kind === 'plan' ? model.value.progress.why.code : null,
);
const unsaved = useUnsavedInflow();
const missingInVessel = computed(() => {
  const progress = model.value?.progress;
  // With an unsent receipt the vessel talks about the queue and names no source.
  return progress?.kind === 'plan' && progress.why.code === 'missing-inflow' && !unsaved.value
    ? progress.why.sources
    : [];
});
const closeInVessel = computed(() => why.value === 'no-close' || why.value === 'late-close');
const calendar = useTemplateRef<InstanceType<typeof PaydayCalendar>>('calendar');

// A rejected import poisons WebKit's module map for this page. Only warm
// the HTTP cache. The first import belongs to the tap, even after a failure.
const warming = new AbortController();
onMounted(() => {
  const tabs = document.head.querySelector<HTMLMetaElement>('meta[name="tab-files"]');
  if (!tabs) return;
  void Promise.allSettled(
    tabs.content.split(' ').map(async (file) => {
      const response = await fetch(file, { signal: warming.signal });
      await response.arrayBuffer();
    }),
  );
});
onBeforeUnmount(() => warming.abort());

/*
 * Home is every module's numbers at once, so the gesture reloads the screen
 * rather than any one list — and asks for today's rates first, since every
 * total on it is converted. A wide window has no gesture and does not need
 * one: the queries refetch when the window is focused again.
 */
const { toast } = useToast();
const { refresh: refreshRates } = useRefreshRates();
const { refresh, isPending: refreshing } = useScreenRefresh(refreshRates);
async function refreshHome() {
  if (!(await refresh())) toast(t('rates.refreshFailed'));
}
</script>

<template>
  <!-- The whole screen is one answer, so the whole screen is what is pulled. -->
  <PullToRefresh :refreshing="refreshing" :busy-label="t('a11y.refreshing')" @refresh="refreshHome">
    <section class="flex flex-col gap-3 pb-2 md:gap-8 md:pb-8">
      <h1 class="sr-only">
        {{ t('dashboard.title') }}
      </h1>

      <HomeHeader class="max-md:mb-2" />

      <div v-if="state === 'failed'" data-testid="dash-error">
        <RouteError
          :title="t('dashboard.error.title')"
          :action-label="t('dashboard.error.retry')"
          :pending-label="t('readState.retrying')"
          :pending="retrying"
          @retry="retry"
        />
      </div>

      <div v-else-if="state === 'offline'" data-testid="dash-offline">
        <ScreenNotice
          :title="t('dashboard.offline.title')"
          :body="t('dashboard.offline.body')"
          :action-label="t('dashboard.offline.retry')"
          :pending-label="t('readState.retrying')"
          :pending="retrying"
          @action="retry"
        />
      </div>

      <div v-else-if="state === 'missing'" data-testid="dash-missing">
        <ScreenNotice
          :title="t('dashboard.missing.title')"
          :body="t('dashboard.missing.body')"
          :action-label="t('dashboard.missing.action')"
          :pending="refreshing"
          :pending-label="t('pending.updating')"
          @action="refreshHome"
        />
      </div>

      <!-- As tall as what comes in its place, down to the first card. -->
      <div v-else-if="!model" class="home-columns" data-testid="dash-loading">
        <div class="flex flex-col gap-3">
          <Skeleton class="h-6 w-32" />
          <Skeleton class="h-14 w-72 max-w-full" />
          <Skeleton class="h-10 w-56" />
          <Skeleton class="h-5 w-44" />
          <AccountStrip loading />
          <Skeleton class="h-[31rem] w-full rounded-2xl" />
        </div>
        <PaydaySkeleton />
      </div>

      <HomeStart v-else-if="empty" />

      <!--
        The total and the vessel are there with the first frame: they are what
        the screen was opened for. The blocks under them arrive in reading order.
      -->
      <div v-else class="home-columns">
        <div class="flex min-w-0 flex-col gap-3 md:gap-5">
          <CapitalTotalBlock
            :capital="model.capital"
            :assets="model.assets"
            :owed="model.owed"
            :on-accounts="model.onAccounts"
            :since="model.since"
          />
          <AccountStrip />
          <div class="flex min-w-0 flex-col gap-1 empty:hidden">
            <CloseReminderBlock
              v-if="reminder?.state === 'ready' && !closeInVessel"
              class="mb-1"
              :reminder="reminder"
            />
            <!-- Closing the month asks for every balance, so there it would be a second way to one thing. -->
            <OldBalances
              v-if="why !== 'old-balances' && !(closeInVessel && reminder?.state === 'ready')"
            />
          </div>
          <VesselEmptyCard v-if="model.progress.kind === 'no-plan'" />
          <VesselCard
            v-else
            :model="model"
            :progress="model.progress"
            :today="today"
            :reminder="reminder"
            :names="names"
            :retrying="retrying"
            @calendar="calendar?.show()"
            @retry="retry"
          />
          <RateNote
            v-if="rateDate"
            class="pointer-coarse:-my-2"
            :date="rateDate.date"
            :codes="[rateDate.base]"
            data-testid="dash-rate-note"
          />
          <!-- Waiting is nothing to do yet, so it does not stand before the vessel. -->
          <CloseReminderBlock
            v-if="reminder?.state === 'waiting' && !closeInVessel"
            :reminder="reminder"
          />
        </div>
        <div class="flex min-w-0 flex-col gap-3 md:gap-5">
          <Motion v-bind="listStagger(1)">
            <PaydayCalendar
              ref="calendar"
              :payday="model.payday"
              :spending="model.spending"
              :has-accounts="model.has.accounts"
              :missing-in-vessel="missingInVessel"
              :snapshots="snapshots"
              :inflows="receipts"
              :sources="sources"
              :source-rows="sourceRows"
              :days="model.calendar"
              :undated="model.undatedExpenses"
              :has-outgo="model.has.outgo"
              :categories="categoryOf"
            />
          </Motion>
          <Motion v-bind="listStagger(2)">
            <SavedMonths :months="model.saved" :has-months="model.has.months" />
          </Motion>
          <Motion v-if="model.currencies.length" v-bind="listStagger(3)" class="mt-1">
            <CurrencyTiles :currencies="model.currencies" />
          </Motion>
        </div>
      </div>
    </section>
  </PullToRefresh>
</template>

<style scoped>
.home-columns {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  align-items: start;
  gap: 0.75rem;
}
@media (width >= 64rem) {
  .home-columns {
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 2.5rem;
  }
}
</style>
