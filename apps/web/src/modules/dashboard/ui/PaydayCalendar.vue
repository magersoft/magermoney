<script setup lang="ts">
/**
 * How long until the pay, and what comes and goes on the way: a dial of the
 * wait and five weeks from this Monday. A day says what falls on it in the line
 * under the grid; the grid itself carries no amounts, so hiding them changes
 * nothing in it. A charge and a payout differ by the picture and not only by
 * the colour of the day, and one charge from another by what it is for: the
 * picture of a common category, or the first letter where there is none.
 *
 * Expenses without a day cannot be in the grid. They are counted, with the way
 * to give them one, because the list looks complete without them.
 */
import { computed, ref, useTemplateRef } from 'vue';
import { useI18n } from 'vue-i18n';
import { RouterLink } from 'vue-router';
import { usePreferredReducedMotion } from '@vueuse/core';
import { BanknoteIcon, CalendarPlusIcon, ChevronRightIcon } from '@lucide/vue';
import { isActiveOn, type IncomeSource } from '@magermoney/domain';
import type { IncomeSourceDto } from '@magermoney/contracts';
import { paydayOptions, usePaydayMark } from '@/modules/income';
import { Button, SelectRow, AmountLockup, HeroAmount, type AmountLocale } from '@magermoney/ui';
import {
  formatDay,
  formatNearDay,
  formatNearDayShort,
  type DateLocale,
} from '@/shared/dates/format';
import { sharedSymbols } from '@/shared/money/shared-symbols';
import { wholeLockup } from '@/shared/money/whole';
import type { CalendarDay, Payday } from '../application/build-dashboard';
import { chargeIcon } from './charge-icon';

const { payday, days, undated, hasOutgo, categories, sources, sourceRows } = defineProps<{
  sources: IncomeSource[];
  sourceRows: IncomeSourceDto[];
  payday: Payday | null;
  days: CalendarDay[];
  undated: number;
  hasOutgo: boolean;
  /** The name of the category of an expense, by the id of the expense. */
  categories: ReadonlyMap<string, string>;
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
const { mark, marking } = usePaydayMark();
const schedules = computed(() =>
  sources.filter((s) => !s.separate && s.payDays.length && isActiveOn(s, today.value)),
);
const primaryLink = computed(
  () => schedules.value.length > 1 && !schedules.value.some((s) => s.isPrimary),
);
const payments = computed(() =>
  sourceRows.flatMap((row) => {
    if (row.separate || !day.value.events.some((e) => e.kind === 'payout' && e.refId === row.id))
      return [];
    const options = paydayOptions(
      sources.find((s) => s.id === row.id),
      today.value,
      dateLocale.value,
    );
    return options.length ? [{ row, options }] : [];
  }),
);
const received = computed(() =>
  sourceRows.filter(
    (s) =>
      !s.separate &&
      s.paidThrough &&
      (s.paidThrough >= today.value || s.paidThrough === day.value.date),
  ),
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
/** The picture of the first charge of the day, or the letter it begins with. */
const charge = (d: CalendarDay) => {
  const first = d.events[0]!;
  const category = categories.get(first.refId);
  return {
    icon: chargeIcon(category, first.name),
    letter: Array.from((category ?? first.name).trim())[0]?.toLocaleUpperCase(locale.value) ?? '',
  };
};
const cells = computed(() =>
  days.map((d) => {
    const kind = kindOf(d);
    return { ...d, kind, charge: kind === 'expense' ? charge(d) : null };
  }),
);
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
        <span v-if="payday" aria-hidden="true" class="payday-days">
          <b>{{ payday.days }}</b>
          <span>{{ t('dashboard.payday.unit', payday.days) }}</span>
        </span>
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
          v-bind="wholeLockup(payday.amount)"
          :locale="amountLocale"
        />
        <span class="text-sm break-words text-muted-foreground"
          >{{ formatNearDay(payday.date, dateLocale) }}, {{ payday.name }}</span
        >
      </span>
      <template v-else>
        <span class="flex min-w-0 flex-[1_1_min-content] items-center gap-2">
          <span class="flex min-w-0 flex-1 flex-col break-words">
            <span class="text-base font-medium">{{
              schedules.length ? t('income.noneAhead') : t('dashboard.payday.none')
            }}</span>
            <span class="text-sm text-muted-foreground">{{
              schedules.length ? t('income.schedule') : t('dashboard.payday.setup')
            }}</span>
          </span>
          <ChevronRightIcon
            aria-hidden="true"
            class="size-4 shrink-0 text-muted-foreground @max-[7rem]/payday:hidden"
          />
        </span>
      </template>
    </component>
    <RouterLink
      v-if="primaryLink"
      to="/plan?tab=income"
      class="inline-flex min-h-11 items-center text-sm text-accent-foreground underline-offset-4 hover:underline"
      data-testid="payday-primary"
    >
      {{ t('income.pickPrimary') }}
    </RouterLink>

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
        v-for="d in cells"
        :key="d.date"
        type="button"
        class="calendar-day"
        :class="[
          d.kind === 'payout' && 'bg-inflow-cell text-ink',
          d.kind === 'expense' && 'bg-outflow-cell text-ink',
          d.date === today && 'calendar-today text-ink',
          !d.kind && d.date !== today && 'text-muted-foreground',
        ]"
        :disabled="d.past"
        :aria-pressed="d.date === day.date"
        :aria-current="d.date === today ? 'date' : undefined"
        :aria-label="says(d)"
        :data-testid="`dash-day-${d.date}`"
        :data-kind="d.kind"
        @click="picked = d.date"
      >
        <BanknoteIcon
          v-if="d.kind === 'payout'"
          aria-hidden="true"
          class="calendar-icon text-inflow-cell-fg"
        />
        <component
          :is="d.charge.icon"
          v-else-if="d.charge?.icon"
          aria-hidden="true"
          class="calendar-icon text-outflow-cell-fg"
        />
        <span
          v-else-if="d.charge"
          aria-hidden="true"
          class="calendar-icon calendar-letter text-outflow-cell-fg"
          >{{ d.charge.letter }}</span
        >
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
      <p
        v-if="day.events.length === 0 && !received.some((s) => s.paidThrough === day.date)"
        class="text-muted-foreground"
      >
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
          v-bind="wholeLockup(e.amount)"
          :show-code="needsCode(e.amount.currency.code)"
          :locale="amountLocale"
        />
      </p>
    </div>

    <div v-for="{ row, options } in payments" :key="row.id" class="border-t border-border pt-1">
      <p v-if="payments.length > 1" class="text-sm break-words">
        {{ row.name }}
      </p>
      <SelectRow
        v-if="options.length > 1"
        :model-value="options[0]!.value"
        :options="options"
        :label="t('income.when')"
        :disabled="marking"
        data-testid="next-payday"
        @update:model-value="(date) => mark(row, options.find((o) => o.value === date)?.through)"
      />
      <Button
        v-if="day.date === options[0]!.value"
        variant="ghost"
        class="min-h-11 text-accent-foreground"
        :disabled="marking"
        data-testid="payday-mark"
        @click="
          picked = day.date;
          mark(row, day.date);
        "
      >
        {{ t('income.received') }}
      </Button>
    </div>
    <div
      v-for="row in received"
      :key="'paid-' + row.id"
      class="flex flex-wrap items-center justify-between gap-x-3 text-sm text-muted-foreground"
    >
      <span class="break-words"
        >{{ row.name }} ·
        {{ t('income.paidThrough', { date: formatDay(row.paidThrough!, dateLocale) }) }}</span
      >
      <Button
        variant="ghost"
        class="min-h-11 text-accent-foreground"
        :disabled="marking"
        data-testid="payday-undo"
        @click="mark(row, null)"
      >
        {{ t('income.undoPay') }}
      </Button>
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
  display: flex;
  flex-direction: column;
  align-items: center;
  font-size: 12px;
  line-height: 1.2;
}
.payday-days b {
  font-size: 26px;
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
  width: min(1.125rem, 20px);
  height: min(1.125rem, 20px);
}
.calendar-letter {
  display: grid;
  place-items: center;
  font-size: min(0.875rem, 18px);
  line-height: 1;
  font-weight: 700;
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
