<script setup lang="ts">
/**
 * Home. A read model and nothing else (CONTEXT.md, Dashboard): every number is
 * derived on the client from what the other modules hold (ADR 0003).
 *
 * The order is the reference's (slide 10) and it is the order the questions are
 * asked in: who am I and in what currency, how much in total, where it is, what
 * this month did, what is left of it, what is coming.
 */
import { computed } from 'vue';
import { useI18n } from 'vue-i18n';
import { Motion } from 'motion-v';
import { PullToRefresh, RouteError, Skeleton, listStagger, useToast } from '@magermoney/ui';
import { useDisplayCurrency, useRefreshRates } from '@/modules/rates';
import AmountsToggle from '@/shared/privacy/AmountsToggle.vue';
import ScreenNotice from '@/shared/layout/ScreenNotice.vue';
import { usePrivacy } from '@/shared/privacy';
import { useScreenRefresh } from '@/shared/query/use-screen-refresh';
import { useDashboard } from '../application/use-dashboard';
import AccountsStripBlock from './AccountsStripBlock.vue';
import CloseReminderBlock from './CloseReminderBlock.vue';
import HomeHeader from './HomeHeader.vue';
import MonthPlanDonut from './MonthPlanDonut.vue';
import MonthStatsBlock from './MonthStatsBlock.vue';
import TotalBalanceBlock from './TotalBalanceBlock.vue';
import UpcomingBlock from './UpcomingBlock.vue';

const { t } = useI18n();
const { model, state, rateDate, reminder, retry, retrying } = useDashboard();
const { current } = useDisplayCurrency();
const { tabOnly } = usePrivacy();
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
    <section class="flex flex-col gap-8 pb-8">
      <h1 class="sr-only">
        {{ t('dashboard.title') }}
      </h1>

      <HomeHeader />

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
        <Skeleton class="h-11 w-56" />
        <Skeleton class="h-5 w-40" />
        <Skeleton class="h-28 w-full" />
        <Skeleton class="h-28 w-full" />
      </div>

      <!-- The blocks arrive in reading order once the numbers exist: one
         orchestrated entry, the same preset the account groups use. -->
      <template v-else>
        <Motion v-bind="listStagger(0)" class="relative">
          <TotalBalanceBlock
            :capital="model.capital"
            :assets="model.assets"
            :rate-date="rateDate"
            :days="model.payday.days"
            :per-day="model.payday.perDay"
          />
          <!-- Beside the capital's name, over the block and not in it: the block is a link. -->
          <AmountsToggle class="absolute -top-3.5 -right-3" data-testid="home-hide-amounts" />
          <p v-if="tabOnly" class="text-ink mt-2 text-sm" data-testid="home-amounts-tab-only">
            {{ t('privacy.tabOnly') }}
          </p>
        </Motion>
        <Motion v-bind="listStagger(1)">
          <AccountsStripBlock :capital="model.capital" :base-code="current" />
        </Motion>
        <!--
        The reference sets Statistics and Budget side by side (slide 10). On a
        phone they stack, because a ring beside two tiles at 375px is three
        things fighting for the same column.
      -->
        <!-- Above the month's tiles: the month it is about is the one they compare against. -->
        <Motion v-if="reminder" v-bind="listStagger(2)">
          <CloseReminderBlock :reminder="reminder" />
        </Motion>
        <Motion v-bind="listStagger(2)">
          <div class="grid gap-8 md:grid-cols-2 md:items-start md:gap-6">
            <MonthStatsBlock
              :stats="model.stats"
              :unconvertible="model.incomeUnconvertible.map((r) => r.name)"
            />
            <MonthPlanDonut :plan="model.plan" :empty="planEmpty" />
          </div>
        </Motion>
        <Motion v-bind="listStagger(3)">
          <UpcomingBlock :days="model.upcoming" :undated="model.undatedExpenses" />
        </Motion>
      </template>
    </section>
  </PullToRefresh>
</template>
