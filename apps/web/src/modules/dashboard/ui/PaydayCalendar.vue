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
import { computed, onScopeDispose, ref, useId, useTemplateRef } from 'vue';
import { usePendingDebit } from '@/modules/spends';
import { useI18n } from 'vue-i18n';
import { RouterLink } from 'vue-router';
import { usePreferredReducedMotion } from '@vueuse/core';
import { BanknoteIcon, CalendarPlusIcon, ChevronRightIcon, PencilIcon } from '@lucide/vue';
import { beforeMark, perDay, type Inflow, type IncomeSource } from '@magermoney/domain';
import type { IncomeSourceDto } from '@magermoney/contracts';
import { PaydayActions, usePaydayMark } from '@/modules/income';
import type { useSnapshots } from '@/modules/snapshots';
import {
  amountsHidden,
  takePassingToasts,
  Button,
  Sheet,
  SheetContent,
  SheetTitle,
  AmountLockup,
  HeroAmount,
  type AmountLocale,
} from '@magermoney/ui';
import {
  formatDay,
  formatNearDay,
  formatNearDayShort,
  type DateLocale,
} from '@/shared/dates/format';
import { RecordedLine, useRecordedInPlace, useWriteHold, type Recorded } from '@/shared/forms';
import { usePressBegan } from '@/shared/layout/double-tap';
import { sharedSymbols } from '@/shared/money/shared-symbols';
import { wholeLockup } from '@/shared/money/whole';
import type { CalendarDay, DashboardModel, Payday } from '../application/build-dashboard';
import { chargeIcon } from './charge-icon';

const {
  payday,
  spending,
  hasAccounts,
  inflows,
  missingInVessel,
  snapshots,
  days,
  undated,
  hasOutgo,
  categories,
  sources,
  sourceRows,
} = defineProps<{
  inflows: Inflow[];
  snapshots: ReturnType<typeof useSnapshots>;
  missingInVessel: readonly string[];
  sources: IncomeSource[];
  sourceRows: IncomeSourceDto[];
  payday: Payday | null;
  spending: DashboardModel['spending'];
  hasAccounts: boolean;
  days: CalendarDay[];
  undated: number;
  hasOutgo: boolean;
  /** The name of the category of an expense, by the id of the expense. */
  categories: ReadonlyMap<string, string>;
}>();

const debit = usePendingDebit();
const { t, locale } = useI18n();
const amountLocale = computed(() => locale.value as AmountLocale);
const dateLocale = computed(() => locale.value as DateLocale);
// Use the very days in the dial. Even the absence of a balance is private.
const figure = computed(() => {
  const { count, total, missingRate } = spending;
  if (!payday?.days || !count || missingRate) return null;
  if (amountsHidden()) return { debt: false, amount: '0', balance: '0' };
  if (!total) return null;
  const debt = total.isNegative() && !total.isZero();
  const rounded = total.round();
  if (debt && rounded.isZero())
    return { debt, tiny: true, amount: `1e-${total.currency.scale}`, balance: '0' };
  const balance = rounded.toString();
  return { debt, balance, amount: debt ? balance : perDay(total, payday.days).toString() };
});
const destination = computed(() => {
  const { count, oldestId, stale, missingRate } = spending;
  if (!hasAccounts) return { name: 'account-new' };
  if (missingRate) return { name: 'rates' };
  return oldestId && (count === 1 || (stale && !amountsHidden()))
    ? { name: 'account', params: { id: oldestId } }
    : { name: 'accounts' };
});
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
/* A mark and what takes one back stand side by side, so there is one turn for all of them. */
const { mark, writes } = usePaydayMark();
const schedules = computed(() =>
  sources.filter(
    (s) => !s.separate && s.payDays.length && (!s.activeTo || s.activeTo >= today.value),
  ),
);
const choices = computed(() =>
  sourceRows.flatMap((row) => {
    const source = schedules.value.find((s) => s.id === row.id);
    return source ? [{ row, source }] : [];
  }),
);
const open = ref(false);
// A second tap in the same gesture lands on the backdrop or on the new sheet.
const pressBegan = usePressBegan(() => true);
let openedAt = -Infinity;
function showPayments(event: MouseEvent) {
  openedAt = event.detail ? pressBegan() : -Infinity;
  takePassingToasts();
  hold.opened();
  open.value = true;
}
function guard(event: Event) {
  if (pressBegan() !== openedAt) return;
  event.preventDefault();
  event.stopPropagation();
}
// Keep Undo inside the focus trap while there is another question. On close,
// RecordedLine hands the latest receipt to the usual toast (including Undo).
const hold = useWriteHold('inflow', () => open.value);
const lastReceipt = useRecordedInPlace(() => open.value, hold.told);
const actions = useTemplateRef<InstanceType<typeof PaydayActions>[]>('actions');
const report = computed(() => {
  const here = hold.here();
  const active = open.value;
  return (receipt: Recorded) => {
    if (!active || !open.value) return false;
    lastReceipt.tell(receipt);
    // A late answer may offer Undo but never closes a newly opened sheet.
    // The next question can also belong to a different source.
    if (here() && !actions.value?.some((action) => action.asking)) open.value = false;
    return true;
  };
});
onScopeDispose(() => {
  open.value = false;
});
const description = useId();
// Only a past gap earns a dot. An advance that would require confirmation
// is not a missing receipt. Keep the same close boundary as the question.
const missing = computed(() => {
  if (amountsHidden() || !snapshots.isLoaded.value) return false;
  const last = snapshots.snapshots.value.at(-1);
  return schedules.value.some(
    (source) =>
      !missingInVessel.includes(source.id) &&
      beforeMark({
        source,
        inflows,
        today: today.value,
        through: today.value,
        closedOn: last?.kind === 'closed' ? last.takenOn : undefined,
      })?.kind === 'missing',
  );
});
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
    class="relative flex min-w-0 flex-col gap-3 rounded-2xl bg-surface p-[min(1rem,16px)] shadow-card"
    data-testid="dash-calendar"
  >
    <component
      :is="payday ? 'div' : RouterLink"
      v-bind="
        payday
          ? { 'data-testid': 'dash-payday' }
          : { to: { name: 'plan', query: { tab: 'income' } }, 'data-testid': 'dash-payday-setup' }
      "
      class="@container/payday flex flex-wrap items-center gap-x-3 gap-y-2 rounded-xl outline-offset-2 focus-visible:outline-2 focus-visible:outline-ring"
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
      <span
        v-if="payday"
        class="flex min-w-0 flex-[1_1_min-content] flex-col @max-[11rem]/payday:basis-full"
      >
        <h2
          class="text-base font-medium text-balance @min-[11rem]/payday:pe-9"
          data-testid="dash-days"
        >
          {{
            payday.days === 0
              ? t('dashboard.payday.today')
              : t('dashboard.payday.days', { n: payday.days }, payday.days)
          }}
        </h2>
        <span
          v-if="figure && debit !== 'unpriced'"
          class="flex flex-wrap items-baseline gap-x-1.5"
          :data-testid="figure.debt ? 'dash-debt' : 'dash-daily'"
        >
          <span v-if="!amountsHidden() && debit === 'approx'" class="text-sm">{{
            t('dashboard.approx')
          }}</span>
          <span v-if="figure.tiny" class="text-sm">{{ t('dashboard.payday.tinyDebt') }}</span>
          <HeroAmount
            inline
            class="[--hero-size:1.75rem]"
            :amount="figure.amount"
            :code="spending.currency.code"
            :scale="spending.currency.scale"
            :locale="amountLocale"
          />
          <span v-if="!figure.tiny" class="text-sm">{{
            figure.debt ? t('dashboard.payday.debt') : t('dashboard.payday.daily')
          }}</span>
        </span>
        <span class="text-sm text-muted-foreground">
          <time :datetime="payday.date">{{ formatNearDay(payday.date, dateLocale) }}</time
          >, <span class="break-words">{{ payday.name }}</span
          >{{ ' ' }}
          <AmountLockup
            variant="in"
            wrap
            data-testid="dash-payout"
            v-bind="wholeLockup(payday.amount)"
            :locale="amountLocale"
          />
        </span>
      </span>
      <template v-else>
        <span
          class="flex min-w-0 flex-[1_1_min-content] items-center gap-2 @min-[11rem]/payday:pe-9 @max-[11rem]/payday:basis-full"
        >
          <span class="flex min-w-0 flex-1 flex-col break-words">
            <span class="text-base font-medium">{{
              schedules.length ? t('income.noneAhead') : t('dashboard.payday.none')
            }}</span>
          </span>
          <ChevronRightIcon
            aria-hidden="true"
            class="size-4 shrink-0 text-muted-foreground @max-[7rem]/payday:hidden"
          />
        </span>
      </template>
    </component>
    <button
      type="button"
      class="absolute end-2 top-2 grid size-11 place-items-center rounded-full text-muted-foreground hover:bg-surface-sunken hover:text-ink focus-visible:outline-2 focus-visible:outline-ring"
      :aria-label="t('dashboard.payday.settings')"
      :aria-describedby="missing ? description : undefined"
      aria-haspopup="dialog"
      :aria-expanded="open"
      data-testid="payday-settings"
      @click="showPayments"
    >
      <PencilIcon aria-hidden="true" class="size-5" />
      <span
        v-if="missing"
        aria-hidden="true"
        class="absolute end-1 top-1 size-2 rounded-full bg-accent-foreground"
      />
    </button>
    <span v-if="missing" :id="description" class="sr-only" data-testid="payday-dot">{{
      t('dashboard.payday.missing')
    }}</span>
    <RouterLink
      v-if="payday?.days"
      :to="destination"
      data-testid="dash-spending"
      class="-my-2 flex min-h-11 items-center gap-1 rounded-lg text-sm text-muted-foreground hover:text-ink focus-visible:outline-2 focus-visible:outline-ring"
    >
      <span class="min-w-0 break-words">
        <template v-if="!hasAccounts">{{ t('dashboard.payday.create') }}</template>
        <template v-else-if="!spending.count">{{ t('dashboard.payday.choose') }}</template>
        <template v-else-if="spending.missingRate">{{ t('dashboard.payday.rate') }}</template>
        <template v-else-if="!figure">{{ t('dashboard.payday.record') }}</template>
        <template v-else>
          <template v-if="!figure.debt">
            {{ t('dashboard.payday.from') }}
            <AmountLockup
              wrap
              :amount="figure.balance"
              :code="spending.currency.code"
              :scale="spending.currency.scale"
              :locale="amountLocale"
            />
            ·
          </template>
          {{ t('dashboard.payday.accounts', { n: spending.count }, spending.count) }}
          <template v-if="!amountsHidden() && spending.asOf">
            · <span class="sr-only">{{ t('dashboard.payday.asOf') }} </span>
            <time class="inline-block max-w-full" :datetime="spending.asOf">{{
              formatDay(spending.asOf, dateLocale)
            }}</time>
          </template>
          <span v-if="!amountsHidden() && spending.stale" class="text-accent-foreground">
            · {{ t('dashboard.payday.update') }}</span
          >
          <template v-if="!figure.debt && spending.chargesBeforePay">
            · {{ t('dashboard.payday.beforeCharges') }}</template
          >
        </template>
      </span>
      <ChevronRightIcon aria-hidden="true" class="size-4 shrink-0" />
    </RouterLink>
    <Sheet v-model:open="open">
      <SheetContent
        side="bottom"
        :aria-describedby="undefined"
        class="mx-auto max-h-[92dvh] w-full max-w-lg gap-0 rounded-t-2xl"
        data-testid="paydays-sheet"
        :close-label="t('sheet.close')"
        @pointer-down-outside="guard"
        @click.capture="guard"
      >
        <SheetTitle class="ps-4 pe-14 pt-5 pb-3 text-lg font-medium wrap-anywhere">
          {{ t('dashboard.payday.title') }}
        </SheetTitle>
        <div
          class="min-h-0 divide-y divide-border overflow-y-auto px-4 pb-[max(1rem,env(safe-area-inset-bottom))]"
        >
          <section
            v-for="{ row, source } in choices"
            :key="row.id"
            class="min-w-0 pb-3 pt-1"
            :aria-label="row.name"
            data-testid="payday-source"
          >
            <RouterLink
              :to="{ name: 'income-source', params: { id: row.id } }"
              class="flex min-h-11 items-center gap-2 text-base font-medium text-accent-foreground hover:underline"
              @click="open = false"
            >
              <span class="min-w-0 wrap-anywhere">{{ row.name }}</span>
              <ChevronRightIcon aria-hidden="true" class="size-4 shrink-0" />
            </RouterLink>
            <PaydayActions
              ref="actions"
              :row="row"
              :source="source"
              :inflows="inflows"
              :report="report"
              :snapshots="snapshots"
              :writes="writes"
              choose-next
            />
            <div
              v-if="row.paidThrough"
              class="flex flex-wrap items-center justify-between gap-x-2 pt-1 text-muted-foreground"
            >
              <span class="wrap-anywhere">{{
                t('income.paidThrough', { date: formatDay(row.paidThrough, dateLocale) })
              }}</span>
              <Button
                variant="ghost"
                class="min-h-11 h-auto max-w-full whitespace-normal wrap-anywhere text-accent-foreground"
                :disabled="writes.busy.value"
                :pending="writes.is('undo:' + row.id)"
                :pending-label="t('pending.undoing')"
                data-testid="payday-undo"
                @click="mark(row, null, 'undo:' + row.id)"
              >
                {{ t('income.undoPay') }}
              </Button>
            </div>
          </section>
          <div v-if="!choices.length">
            <p class="text-muted-foreground">
              {{ t('dashboard.payday.empty') }}
            </p>
            <RouterLink
              :to="{ name: 'plan', query: { tab: 'income' } }"
              class="flex min-h-11 items-center text-accent-foreground hover:underline"
              @click="open = false"
            >
              {{ t('income.schedule') }}
            </RouterLink>
          </div>
        </div>
        <RecordedLine
          v-if="lastReceipt.last.value"
          class="mx-4 max-h-[35dvh] overflow-y-auto"
          :line="lastReceipt"
          :disabled="lastReceipt.undoing.value"
          @undo="lastReceipt.undo()"
        />
      </SheetContent>
    </Sheet>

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
        <span v-if="dayNumber(d.date) === 1" class="calendar-month">{{
          formatNearDayShort(d.date, dateLocale)
        }}</span>
        <span v-else>{{ dayNumber(d.date) }}</span>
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
          v-bind="wholeLockup(e.amount)"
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
  container-type: inline-size;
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
/* The month abbreviation on the first must also fit in a seventh of the grid. */
.calendar-month {
  font-size: clamp(12px, 5cqi, 1em);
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
