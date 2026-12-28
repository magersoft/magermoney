<script setup lang="ts">
/**
 * Two months' facts, each naming its own month: what arrived in the running one,
 * and what the latest closed one put aside (or changed by, where the rate moves
 * cannot be told apart), which leads to Итоги (spec §6,
 * "Home").
 *
 * Beside each stands the same figure a month earlier, as an amount. There is no
 * percentage: half a month against a whole one read as a fall of half, and a
 * smaller saving as a loss. Red is left to a month that spent more than it got.
 *
 * Before any month has a Saved — nothing is closed yet, or only the first
 * month, which is the starting point — the second tile is the month's planned
 * outgo and says so: a plan, never passed off as spending.
 */
import { computed, markRaw } from 'vue';
import { useI18n } from 'vue-i18n';
import { RouterLink } from 'vue-router';
import { addDays, firstDayOf, firstOfMonth, type IsoDate, type Money } from '@magermoney/domain';
import {
  StatTile,
  amountsHidden,
  formatAmountLockup,
  lockupLabel,
  type AmountLocale,
} from '@magermoney/ui';
import { todayIso } from '@/modules/rates';
import { formatMonthIn, formatMonthName, type DateLocale } from '@/shared/dates/format';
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
const today = todayIso();
const monthIn = (day: IsoDate) => formatMonthIn(day, locale.value as DateLocale);
const monthName = (day: IsoDate) => formatMonthName(day, locale.value as DateLocale);
const before = (amount: Money, day: IsoDate, signed = false) =>
  t('dashboard.stats.before', {
    amount: lockupLabel(
      formatAmountLockup(amount.round().toString(), {
        code: amount.currency.code,
        scale: amount.currency.scale,
        locale: amountLocale.value,
        signed,
      }),
    ),
    month: monthIn(day),
  });
/*
 * A month that had nothing says nothing, but keeps the place of the line. Hidden
 * the line is always there, as a missing one would tell; and a line that came
 * with the mask would move the screen under the eye that was pressed.
 */
const lastMonth = ({ amount, previous }: { amount: Money; previous: Money | null }) =>
  previous || amountsHidden()
    ? before(previous ?? amount, addDays(firstOfMonth(today), -1))
    : '\u00a0';
const savedLabel = computed(() =>
  !stats.saved
    ? ''
    : stats.saved.withRates
      ? t('dashboard.stats.changed', { month: monthName(firstDayOf(stats.saved.month)) })
      : t('dashboard.stats.saved', { month: monthIn(firstDayOf(stats.saved.month)) }),
);
const savedBefore = computed(() => {
  const previous = stats.saved?.previous;
  return previous ? before(previous.amount, firstDayOf(previous.month), true) : undefined;
});
/* A component handed through a prop, so it must not be made reactive on the way. */
const link = markRaw(RouterLink);
</script>

<template>
  <section class="flex flex-col gap-2" :aria-label="t('dashboard.stats.title')">
    <!-- Side by side while a whole amount fits, one under the other in enlarged text. -->
    <div class="grid grid-cols-[repeat(auto-fit,minmax(min(100%,8.25rem),1fr))] gap-3">
      <StatTile
        class="max-md:py-3"
        data-testid="dash-stat-income"
        :as="link"
        href="/plan?tab=income"
        :label="t('dashboard.stats.income', { month: monthIn(today) })"
        :amount="stats.income.amount.toString()"
        :code="stats.income.amount.currency.code"
        :scale="stats.income.amount.currency.scale"
        :locale="amountLocale"
        variant="in"
        :note="lastMonth(stats.income)"
      />

      <StatTile
        v-if="stats.saved"
        class="max-md:py-3"
        data-testid="dash-stat-saved"
        :as="link"
        href="/goals?tab=results"
        :label="savedLabel"
        :amount="stats.saved.amount.toString()"
        :code="stats.saved.amount.currency.code"
        :scale="stats.saved.amount.currency.scale"
        :locale="amountLocale"
        variant="change"
        :note="savedBefore"
      />

      <StatTile
        v-else
        class="max-md:py-3"
        data-testid="dash-stat-outgo"
        :as="link"
        href="/plan?tab=expenses"
        :label="t('dashboard.stats.outgo', { month: monthName(today) })"
        :amount="stats.outgo.amount.toString()"
        :code="stats.outgo.amount.currency.code"
        :scale="stats.outgo.amount.currency.scale"
        :locale="amountLocale"
        variant="out"
        :note="lastMonth(stats.outgo)"
      />
    </div>

    <p
      v-if="stats.saved?.incomplete"
      class="text-xs text-muted-foreground"
      data-testid="dash-stat-saved-unpriced"
    >
      {{ t('dashboard.stats.savedUnpriced', { name: savedLabel }) }}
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
