<script setup lang="ts">
/**
 * Home. A read model and nothing else (CONTEXT.md, Dashboard): every number is
 * derived on the client from what the other modules hold (ADR 0003).
 *
 * It opens with the capital and the one picture of it (docs/design/direction.md,
 * «Рельеф»): how much, is it more than at the last close, why, and how the
 * years went. Then the order the questions are asked in: what can be spent
 * before payday, where the money is, what the month did, what it will leave
 * and what is coming.
 */
import { computed, onMounted, onBeforeUnmount } from 'vue';
import { useI18n } from 'vue-i18n';
import { Motion } from 'motion-v';
import { PullToRefresh, RouteError, Skeleton, listStagger, useToast } from '@magermoney/ui';
import { OldBalances } from '@/modules/accounts';
import { RateNote, useDisplayCurrency, useRefreshRates } from '@/modules/rates';
import ScreenNotice from '@/shared/layout/ScreenNotice.vue';
import { useScreenRefresh } from '@/shared/query/use-screen-refresh';
import { useDashboard } from '../application/use-dashboard';
import AccountsStripBlock from './AccountsStripBlock.vue';
import CapitalHistoryBlock from './CapitalHistoryBlock.vue';
import CapitalTotalBlock from './CapitalTotalBlock.vue';
import CloseReminderBlock from './CloseReminderBlock.vue';
import HomeHeader from './HomeHeader.vue';
import MonthPlanBlock from './MonthPlanBlock.vue';
import MonthStatsBlock from './MonthStatsBlock.vue';
import PaydayBlock from './PaydayBlock.vue';
import UpcomingBlock from './UpcomingBlock.vue';

const { t } = useI18n();
const { model, empty, state, rateDate, reminder, history, retry, retrying } = useDashboard();
const { current } = useDisplayCurrency();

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
const planEmpty = computed(() => !model.value?.has.sources && !model.value?.has.outgo);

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
          :action-label="t(retrying ? 'readState.retrying' : 'dashboard.error.retry')"
          :pending="retrying"
          @retry="retry"
        />
      </div>

      <div v-else-if="state === 'offline'" data-testid="dash-offline">
        <ScreenNotice
          :title="t('dashboard.offline.title')"
          :body="t('dashboard.offline.body')"
          :action-label="t(retrying ? 'readState.retrying' : 'dashboard.offline.retry')"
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
          @action="refreshHome"
        />
      </div>

      <div v-else-if="!model" class="flex flex-col gap-4" data-testid="dash-loading">
        <Skeleton class="h-6 w-32" />
        <Skeleton class="h-14 w-72 max-w-full lg:h-24" />
        <Skeleton class="h-52 w-full lg:h-80" />
        <Skeleton class="h-28 w-full" />
      </div>

      <AccountsStripBlock v-else-if="empty" alone :capital="model.capital" :base-code="current" />

      <!--
        The capital and its picture are there with the first frame: they are what
        the screen was opened for. The blocks under them arrive in reading order.
      -->
      <template v-else>
        <!-- One element whether the months have arrived or not, so the total never moves for them. -->
        <CapitalHistoryBlock :history="history ?? []">
          <template #lead>
            <CapitalTotalBlock
              :capital="model.capital"
              :assets="model.assets"
              :owed="model.owed"
              :on-accounts="history?.at(-1)?.total ?? null"
            />
          </template>
          <!-- Its money has come: the one thing to do here, so it is in the first screen. -->
          <template #due>
            <div class="home-reminders flex min-w-0 flex-col gap-1">
              <CloseReminderBlock
                v-if="reminder?.state === 'ready'"
                class="ready-close mb-1"
                :reminder="reminder"
              />
              <OldBalances />
              <RateNote
                v-if="rateDate"
                :date="rateDate.date"
                :codes="[rateDate.base]"
                data-testid="dash-rate-note"
              />
            </div>
          </template>
          <template #foot>
            <PaydayBlock
              v-if="model.capital.availableUntilPayday || model.payday.days === null"
              :available="model.capital.availableUntilPayday"
              :days="model.payday.days"
              :per-day="model.payday.perDay"
            />
          </template>
        </CapitalHistoryBlock>
        <Motion v-bind="listStagger(1)">
          <AccountsStripBlock :capital="model.capital" :base-code="current" />
        </Motion>
        <Motion v-bind="listStagger(2)">
          <div class="grid grid-cols-[minmax(0,1fr)] gap-3 md:gap-8 lg:grid-cols-2 lg:items-start">
            <div class="flex min-w-0 flex-col gap-3 md:gap-8">
              <!-- Waiting is nothing to do yet, so it stays by the month's tiles, which compare against the same month. -->
              <CloseReminderBlock v-if="reminder?.state === 'waiting'" :reminder="reminder" />
              <MonthStatsBlock
                :stats="model.stats"
                :unconvertible="model.incomeUnconvertible.map((r) => r.name)"
              />
              <MonthPlanBlock :plan="model.plan" :empty="planEmpty" />
            </div>
            <UpcomingBlock :days="model.upcoming" :undated="model.undatedExpenses" />
          </div>
        </Motion>
      </template>
    </section>
  </PullToRefresh>
</template>

<style scoped>
/* The notice takes the last room above the pill. Keep the two warnings
   after the comparison and move only the action, without duplicating it. */
@media (height < 40rem) and (width < 64rem) {
  main:has([data-notice]) .history-comparison + .home-reminders:has(.ready-close) {
    display: contents;
  }

  main:has([data-notice]) .history-comparison + .home-reminders > .ready-close {
    order: -1;
    margin-bottom: 0;
  }
}
</style>
