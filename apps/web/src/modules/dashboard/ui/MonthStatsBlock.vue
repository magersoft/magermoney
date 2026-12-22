<script setup lang="ts">
/**
 * The reference's two statistics tiles (slide 10), both facts. Income is the
 * Inflows that arrived this month, against the ones that arrived last month.
 * The second is what the latest closed month put aside, against the month
 * before it, and it leads to Итоги where the rest of the year is (spec §6,
 * "Home"). Putting aside more is the good direction.
 *
 * Before any month has a Saved — nothing is closed yet, or only the first
 * month, which is the starting point — the second tile is the month's planned
 * outgo against last month's plan, and says «План трат»: a plan, compared with
 * a plan, never passed off as spending.
 */
import { computed, markRaw } from 'vue';
import { useI18n } from 'vue-i18n';
import { RouterLink } from 'vue-router';
import { firstDayOf } from '@magermoney/domain';
import { StatTile, type AmountLocale } from '@magermoney/ui';
import { formatMonthIn, type DateLocale } from '@/shared/dates/format';
import type { DashboardModel } from '../application/build-dashboard';

const { stats, unconvertible } = defineProps<{
  stats: DashboardModel['stats'];
  /**
   * Sources and receipts the rates cannot price, a receipt at its own day's
   * rate, this month or last. Named, never silently left out of the tile.
   */
  unconvertible: readonly string[];
}>();

const { t, locale } = useI18n();
const amountLocale = computed(() => locale.value as AmountLocale);
const names = computed(() => [...new Set(unconvertible)].join(', '));
const savedLabel = computed(() =>
  stats.saved
    ? t('dashboard.stats.saved', {
        month: formatMonthIn(firstDayOf(stats.saved.month), locale.value as DateLocale),
      })
    : '',
);
/* A component handed through a prop, so it must not be made reactive on the way. */
const link = markRaw(RouterLink);
</script>

<template>
  <section class="flex flex-col gap-2" :aria-label="t('dashboard.stats.title')">
    <div class="grid grid-cols-2 gap-3">
      <StatTile
        data-testid="dash-stat-income"
        :as="link"
        href="/plan?tab=income"
        :label="t('dashboard.stats.income')"
        :amount="stats.income.amount.toString()"
        :code="stats.income.amount.currency.code"
        :scale="stats.income.amount.currency.scale"
        :locale="amountLocale"
        :delta="stats.income.delta"
        :delta-caption="t('dashboard.stats.vsLastMonth')"
      >
        <template #icon>
          <svg
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            stroke-width="1.5"
            stroke-linecap="round"
            stroke-linejoin="round"
            class="size-5"
          >
            <path d="M12 5v14m0 0-5-5m5 5 5-5" />
          </svg>
        </template>
      </StatTile>

      <StatTile
        v-if="stats.saved"
        data-testid="dash-stat-saved"
        :as="link"
        href="/goals?tab=results"
        :label="savedLabel"
        :amount="stats.saved.amount.toString()"
        :code="stats.saved.amount.currency.code"
        :scale="stats.saved.amount.currency.scale"
        :locale="amountLocale"
        :delta="stats.saved.delta"
        :delta-caption="t('dashboard.stats.vsMonthBefore')"
      >
        <template #icon>
          <svg
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            stroke-width="1.5"
            stroke-linecap="round"
            stroke-linejoin="round"
            class="size-5"
          >
            <path d="M4 7h16v12H4zM4 7l2-3h12l2 3M10 11h4" />
          </svg>
        </template>
      </StatTile>

      <StatTile
        v-else
        data-testid="dash-stat-outgo"
        :as="link"
        href="/plan?tab=expenses"
        :label="t('dashboard.stats.outgo')"
        :amount="stats.outgo.amount.toString()"
        :code="stats.outgo.amount.currency.code"
        :scale="stats.outgo.amount.currency.scale"
        :locale="amountLocale"
        :delta="stats.outgo.delta"
        :up-is-good="false"
        :delta-caption="t('dashboard.stats.vsLastMonth')"
      >
        <template #icon>
          <svg
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            stroke-width="1.5"
            stroke-linecap="round"
            stroke-linejoin="round"
            class="size-5"
          >
            <path d="M12 19V5m0 0-5 5m5-5 5 5" />
          </svg>
        </template>
      </StatTile>
    </div>

    <p
      v-if="stats.saved?.incomplete"
      class="text-xs text-muted-foreground"
      data-testid="dash-stat-saved-unpriced"
    >
      {{ t('dashboard.stats.savedUnpriced') }}
    </p>
    <p
      v-if="unconvertible.length > 0"
      class="text-xs text-muted-foreground"
      data-testid="dash-stats-unconvertible"
    >
      {{ t('dashboard.unconvertible', { codes: names }) }}
    </p>
  </section>
</template>
