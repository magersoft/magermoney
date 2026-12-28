<script setup lang="ts">
/**
 * How long until the pay, and what comes and goes on the way: a dial of the
 * wait and five weeks from this Monday. A day says what falls on it in the line
 * under the grid; the grid itself carries no amounts, so hiding them changes
 * nothing in it. A charge and a payout differ by the picture and not only by
 * the colour of the day.
 *
 * Expenses without a day cannot be in the grid. They are counted, with the way
 * to give them one, because the list looks complete without them.
 */
import { computed, ref, useTemplateRef } from 'vue';
import { useI18n } from 'vue-i18n';
import { RouterLink } from 'vue-router';
import { usePreferredReducedMotion } from '@vueuse/core';
import { BanknoteIcon, CalendarPlusIcon, ChevronRightIcon, ReceiptIcon } from '@lucide/vue';
import { AmountLockup, HeroAmount, type AmountLocale } from '@magermoney/ui';
import { formatNearDay, formatNearDayShort, type DateLocale } from '@/shared/dates/format';
import { sharedSymbols } from '@/shared/money/shared-symbols';
import type { CalendarDay, Payday } from '../application/build-dashboard';

const { payday, days, undated, hasOutgo } = defineProps<{
  payday: Payday | null;
  days: CalendarDay[];
  undated: number;
  hasOutgo: boolean;
}>();

const { t, locale } = useI18n();
const amountLocale = computed(() => locale.value as AmountLocale);
const dateLocale = computed(() => locale.value as DateLocale);
const TICKS = 16;
const motion = usePreferredReducedMotion();

const today = computed(() => days.find((d) => !d.past)!.date);
const picked = ref<string | null>(null);
/** The day the line is about: the chosen one, or the next with anything on it. */
const day = computed(
  () =>
    days.find((d) => d.date === picked.value) ??
    days.find((d) => d.events.length > 0) ??
    days.find((d) => d.date === today.value)!,
);
const needsCode = computed(() =>
  sharedSymbols(
    days.flatMap((d) => d.events.map((e) => e.amount.currency.code)),
    amountLocale.value,
  ),
);
const WEEKDAYS = computed(() => {
  const name = new Intl.DateTimeFormat(locale.value === 'ru' ? 'ru-RU' : 'en-US', {
    weekday: 'short',
    timeZone: 'UTC',
  });
  return days.slice(0, 7).map((d) => name.format(new Date(d.date)));
});
const kindOf = (d: CalendarDay) =>
  d.events.length === 0 ? null : d.events.some((e) => e.kind === 'payout') ? 'payout' : 'expense';
const says = (d: CalendarDay) =>
  [formatNearDay(d.date, dateLocale.value), ...d.events.map((e) => e.name)].join(', ');
const dayNumber = (date: string) => Number(date.slice(8));

const grid = useTemplateRef<HTMLElement>('grid');
/** From the name of the charges beside the vessel: where they are, day by day. */
defineExpose({
  show: () => {
    grid.value?.scrollIntoView({
      block: 'center',
      behavior: motion.value === 'reduce' ? 'auto' : 'smooth',
    });
    grid.value?.focus({ preventScroll: true });
  },
});
</script>

<template>
  <section
    class="flex min-w-0 flex-col gap-3 rounded-2xl bg-surface p-4 shadow-card"
    data-testid="dash-calendar"
  >
    <component
      :is="payday ? 'div' : RouterLink"
      v-bind="
        payday
          ? { 'data-testid': 'dash-payday' }
          : { to: { name: 'plan', query: { tab: 'income' } }, 'data-testid': 'dash-payday-setup' }
      "
      class="@container/payday flex flex-wrap items-center gap-x-4 gap-y-2 rounded-xl outline-offset-2 focus-visible:outline-2 focus-visible:outline-ring"
    >
      <span class="payday-dial">
        <span
          v-for="i in TICKS"
          :key="i"
          aria-hidden="true"
          class="payday-tick"
          :class="payday && i <= Math.round(payday.waited * TICKS) && 'payday-tick-done'"
          :style="{ transform: `rotate(${(i - 0.5) * (360 / TICKS)}deg)` }"
        />
        <!-- In the dial the letters keep the size of the dial: the same number is in the words beside it. -->
        <span v-if="payday" aria-hidden="true" class="payday-days">{{ payday.days }}</span>
        <CalendarPlusIcon v-else aria-hidden="true" class="size-6 text-accent-foreground" />
      </span>
      <!-- Under the dial where the amount has no room beside it. -->
      <span v-if="payday" class="flex min-w-0 flex-[1_1_min-content] flex-col">
        <h2 class="text-base font-medium" data-testid="dash-days">
          {{
            payday.days === 0
              ? t('dashboard.payday.today')
              : t('dashboard.payday.days', { n: payday.days }, payday.days)
          }}
        </h2>
        <HeroAmount
          inline
          variant="in"
          class="[--hero-size:1.75rem]"
          :amount="payday.amount.round().toString()"
          :code="payday.amount.currency.code"
          :scale="payday.amount.currency.scale"
          :locale="amountLocale"
        />
        <span class="text-sm break-words text-muted-foreground"
          >{{ formatNearDay(payday.date, dateLocale) }}, {{ payday.name }}</span
        >
      </span>
      <template v-else>
        <span class="flex min-w-0 flex-[1_1_min-content] items-center gap-2">
          <span class="flex min-w-0 flex-1 flex-col break-words">
            <span class="text-base font-medium">{{ t('dashboard.payday.none') }}</span>
            <span class="text-sm text-muted-foreground">{{ t('dashboard.payday.setup') }}</span>
          </span>
          <ChevronRightIcon
            aria-hidden="true"
            class="size-4 shrink-0 text-muted-foreground @max-[7rem]/payday:hidden"
          />
        </span>
      </template>
    </component>

    <div
      ref="grid"
      tabindex="-1"
      role="group"
      :aria-label="t('dashboard.calendar.label')"
      class="calendar-grid outline-none"
    >
      <span
        v-for="w in WEEKDAYS"
        :key="w"
        aria-hidden="true"
        class="calendar-weekday text-center text-muted-foreground"
        >{{ w }}</span
      >
      <button
        v-for="d in days"
        :key="d.date"
        type="button"
        class="calendar-day"
        :class="[
          kindOf(d) === 'payout' && 'bg-inflow/16 text-ink',
          kindOf(d) === 'expense' && 'bg-outflow/16 text-ink',
          d.date === today && 'calendar-today text-ink',
          !kindOf(d) && d.date !== today && 'text-muted-foreground',
        ]"
        :disabled="d.past"
        :aria-pressed="d.date === day.date"
        :aria-current="d.date === today ? 'date' : undefined"
        :aria-label="says(d)"
        :data-testid="`dash-day-${d.date}`"
        :data-kind="kindOf(d)"
        @click="picked = d.date"
      >
        <BanknoteIcon
          v-if="kindOf(d) === 'payout'"
          aria-hidden="true"
          class="calendar-icon text-inflow"
        />
        <ReceiptIcon
          v-else-if="kindOf(d) === 'expense'"
          aria-hidden="true"
          class="calendar-icon text-outflow"
        />
        <span>{{
          dayNumber(d.date) === 1 ? formatNearDayShort(d.date, dateLocale) : dayNumber(d.date)
        }}</span>
      </button>
    </div>

    <div class="flex min-h-11 flex-col gap-1 text-sm" aria-live="polite" data-testid="dash-day">
      <p class="font-medium">
        {{
          day.date === today ? t('dashboard.calendar.today') : formatNearDay(day.date, dateLocale)
        }}
      </p>
      <p v-if="day.events.length === 0" class="text-muted-foreground">
        {{ t('dashboard.calendar.nothing') }}
      </p>
      <p
        v-for="(e, i) in day.events"
        :key="`${e.refId}-${i}`"
        class="flex flex-wrap items-baseline justify-between gap-x-3"
      >
        <span class="min-w-0 break-words">{{ e.name }}</span>
        <AmountLockup
          class="ms-auto"
          :variant="e.kind === 'expense' ? 'out' : 'in'"
          :amount="e.amount.round().toString()"
          :code="e.amount.currency.code"
          :scale="e.amount.currency.scale"
          :show-code="needsCode(e.amount.currency.code)"
          :locale="amountLocale"
        />
      </p>
    </div>

    <RouterLink
      v-if="undated > 0 || !hasOutgo"
      :to="{ name: 'plan', query: { tab: 'expenses' } }"
      class="flex min-h-11 items-center gap-2 text-sm text-accent-foreground underline-offset-4 outline-offset-2 hover:underline focus-visible:outline-2 focus-visible:outline-ring"
      data-testid="dash-upcoming-undated"
    >
      <span class="min-w-0 hyphens-auto wrap-anywhere">{{
        undated > 0
          ? t('dashboard.calendar.undated', { n: undated }, undated)
          : t('dashboard.calendar.noOutgo')
      }}</span>
      <ChevronRightIcon aria-hidden="true" class="size-4 shrink-0" />
    </RouterLink>
  </section>
</template>

<style scoped>
.payday-dial {
  position: relative;
  display: grid;
  place-items: center;
  flex: none;
  width: 84px;
  height: 84px;
}
.payday-tick {
  position: absolute;
  left: 38px;
  top: 0;
  width: 8px;
  height: 14px;
  border-radius: 4px;
  background: var(--mm-line);
  transform-origin: 50% 42px;
}
.payday-tick-done {
  background: var(--mm-inflow);
}
.payday-days {
  font-size: 28px;
  line-height: 1;
  font-weight: 600;
  font-variant-numeric: tabular-nums;
}
.calendar-grid {
  display: grid;
  grid-template-columns: repeat(7, minmax(0, 1fr));
  gap: 4px;
  margin-inline: -4px;
}
/* A cell is a seventh of the screen: its letters grow with the text as far as the cell has room. */
.calendar-weekday {
  font-size: min(0.75rem, 16px);
}
.calendar-day {
  position: relative;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  min-width: 0;
  min-height: 46px;
  border-radius: 12px;
  font-size: min(0.75rem, 18px);
  line-height: 1.2;
  font-variant-numeric: tabular-nums;
}
.calendar-icon {
  width: min(1rem, 20px);
  height: min(1rem, 20px);
}
.calendar-day:disabled {
  opacity: 0.6;
}
.calendar-today {
  box-shadow: inset 0 0 0 2px var(--mm-ink);
}
.calendar-day[aria-pressed='true'] {
  outline: 2px solid var(--ring);
  outline-offset: 1px;
}
.calendar-day:focus-visible {
  outline: 3px solid var(--ring);
  outline-offset: 2px;
}
</style>
