<script setup lang="ts">
/**
 * What is next: payouts and charges for thirty days, as one sheet with the days
 * down its left edge. The first few answer the question; the rest open in place.
 *
 * Each amount is in the currency it will actually be paid in, and the sign carries the direction so the list stays ink rather than turning into
 * a traffic light (docs/design/direction.md). The converted figure follows
 * underneath only when the two currencies differ.
 */
import { computed, ref } from 'vue';
import { useI18n } from 'vue-i18n';
import {
  Button,
  TransactionRow,
  formatAmountLockup,
  plainAmount,
  resolveCurrencySymbol,
  type AmountLocale,
} from '@magermoney/ui';
import type { Money, UpcomingEvent } from '@magermoney/domain';
import { useConvertToDisplay } from '@/modules/rates';
import { formatDayAndMonth, type DateLocale } from '@/shared/dates/format';
import type { UpcomingDay } from '../application/build-dashboard';

const { days } = defineProps<{ days: UpcomingDay[]; undated: number }>();

const { t, locale } = useI18n();
const { convertToDisplay, current } = useConvertToDisplay();
const amountLocale = computed(() => locale.value as AmountLocale);

/** How many days answer "what is next"; the rest are a tap away. */
const FIRST = 3;
const all = ref(false);
const shown = computed(() => (all.value ? days : days.slice(0, FIRST)));
/** The day's number and its month, apart: the number is what the eye runs down. */
const parts = (iso: string) => {
  const at = new Date(`${iso}T12:00:00`);
  const intl = locale.value === 'ru' ? 'ru-RU' : 'en-US';
  return {
    day: at.getDate(),
    month: new Intl.DateTimeFormat(intl, { month: 'short' }).format(at).replace('.', ''),
    full: formatDayAndMonth(iso, locale.value as DateLocale),
  };
};

/** A charge leaves; the sign says so, and the row stays ink. */
const signed = (e: UpcomingEvent) =>
  (e.kind === 'expense' ? '-' : '') + e.amount.round().toString();

/** A code is there to tell two dollars apart; beside a sign nothing else on the list has, it is noise. */
const twins = computed(() => {
  const codes = new Set(days.flatMap((d) => d.events.map((e) => e.amount.currency.code)));
  const symbols = [...codes].map((c) => resolveCurrencySymbol(c, amountLocale.value));
  return new Set(symbols.filter((s, i) => s !== null && symbols.indexOf(s) !== i));
});
const needsCode = (code: string) =>
  twins.value.has(resolveCurrencySymbol(code, amountLocale.value));

/** Only worth writing when it is not the same figure twice. */
const inDisplay = (amount: Money): string | undefined => {
  if (amount.currency.code === current.value) return undefined;
  return convertToDisplay(amount).match(
    (money) =>
      plainAmount(
        formatAmountLockup(money.round().toString(), {
          code: money.currency.code,
          locale: amountLocale.value,
          scale: money.currency.scale,
        }),
      ),
    () => undefined,
  );
};
</script>

<template>
  <section class="flex flex-col gap-2">
    <h2 class="text-base font-medium">
      {{ t('dashboard.upcoming.title') }}
    </h2>

    <div
      v-if="days.length === 0"
      class="bg-surface shadow-card flex flex-col items-start gap-2 rounded-xl p-4"
      data-testid="dash-upcoming-empty"
    >
      <p class="text-sm text-muted-foreground">
        {{ t('dashboard.upcoming.empty') }}
      </p>
      <RouterLink
        :to="{ name: 'plan', query: { tab: 'expenses' } }"
        class="inline-flex items-center text-sm text-accent-foreground underline-offset-4 outline-offset-2 hover:underline focus-visible:outline-2 focus-visible:outline-ring pointer-coarse:min-h-11"
      >
        {{ t('dashboard.upcoming.emptyCta') }}
      </RouterLink>
    </div>

    <ul v-else class="flex flex-col gap-1 rounded-xl bg-surface p-2 shadow-card">
      <li
        v-for="d in shown"
        :key="d.date"
        class="flex items-start"
        :data-testid="`dash-upcoming-day-${d.date}`"
      >
        <time :datetime="d.date" class="flex w-12 shrink-0 flex-col items-center py-2">
          <span class="sr-only">{{ parts(d.date).full }}</span>
          <span aria-hidden="true" class="text-lg font-medium tabular-nums">{{
            parts(d.date).day
          }}</span>
          <span aria-hidden="true" class="text-xs text-muted-foreground">{{
            parts(d.date).month
          }}</span>
        </time>
        <ul class="min-w-0 flex-1">
          <li v-for="(e, i) in d.events" :key="`${e.kind}-${e.refId}-${i}`">
            <TransactionRow
              :title="e.name"
              :category="t(`dashboard.upcoming.${e.kind}`)"
              :amount="signed(e)"
              :code="e.amount.currency.code"
              :scale="e.amount.currency.scale"
              :locale="amountLocale"
              :show-code="needsCode(e.amount.currency.code)"
              :time="inDisplay(e.amount)"
            />
          </li>
        </ul>
      </li>
      <li v-if="days.length > shown.length">
        <Button
          variant="ghost"
          class="min-h-11 w-full text-accent-foreground"
          data-testid="dash-upcoming-more"
          @click="all = true"
        >
          {{ t('dashboard.upcoming.more', { n: days.length }) }}
        </Button>
      </li>
    </ul>

    <p v-if="undated > 0" class="text-xs text-muted-foreground" data-testid="dash-upcoming-undated">
      {{ t('dashboard.upcoming.undated', { n: undated }) }}
    </p>
  </section>
</template>
