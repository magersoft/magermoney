<script setup lang="ts">
/**
 * What is next: payouts and charges for thirty days, as one sheet with the days
 * down its left edge. The first few events answer the question, however many
 * days they fall on; the rest open in place.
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
  lockupLabel,
  resolveCurrencySymbol,
  type AmountLocale,
} from '@magermoney/ui';
import type { Money, UpcomingEvent } from '@magermoney/domain';
import { useConvertToDisplay } from '@/modules/rates';
import DayRail from '@/shared/dates/DayRail.vue';
import type { UpcomingDay } from '../application/build-dashboard';
import { countEvents, firstEvents } from '../application/first-events';

const { days } = defineProps<{ days: UpcomingDay[]; undated: number }>();

const { t, locale } = useI18n();
const { convertToDisplay, current } = useConvertToDisplay();
const amountLocale = computed(() => locale.value as AmountLocale);

/** How many events answer "what is next"; the rest are a tap away. */
const FIRST = 4;
const all = ref(false);
const shown = computed(() => (all.value ? days : firstEvents(days, FIRST)));
const count = computed(() => countEvents(days));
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
      lockupLabel(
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
      <DayRail
        v-for="d in shown"
        :key="d.date"
        :day="d.date"
        :data-testid="`dash-upcoming-day-${d.date}`"
      >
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
      </DayRail>
      <li v-if="count > countEvents(shown)">
        <Button
          variant="ghost"
          class="min-h-11 w-full text-accent-foreground"
          data-testid="dash-upcoming-more"
          @click="all = true"
        >
          {{ t('dashboard.upcoming.more', { n: count }) }}
        </Button>
      </li>
    </ul>

    <p v-if="undated > 0" class="text-xs text-muted-foreground" data-testid="dash-upcoming-undated">
      {{ t('dashboard.upcoming.undated', { n: undated }) }}
    </p>
  </section>
</template>
