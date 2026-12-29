<script setup lang="ts">
/**
 * The Expenses segment of the Plan: what the month costs, what the plan leaves
 * after it, and what is charged next (docs/design/direction.md, «План»).
 *
 * The month is the whole frame. A fixed obligation has an active period, so
 * what a month costs is the obligations that were live in it, and paging back
 * is how a plan that has changed is read as it stood. The current month is the
 * plan of today: what is active now is what the total counts, because it stands
 * beside what is left of today's plan. Nothing falls off the edge: what has no
 * day, what is charged once a year, what ended and what starts later are lists
 * of their own under the days, not omissions.
 *
 * The categories are said once, in the line of the list's name. It opens into the
 * share of each, and a share is the filter: picking one keeps its expenses. A
 * wide window has the room to leave it open beside the list. The name picked
 * stands over the list with the way out of it, and a month without that
 * category lets it go.
 *
 * What is left of the income belongs to the Plan, which knows the other two
 * ledgers; it comes in through the `remainder` slot. It is worked out for today
 * and so stands by the current month only: what a closed month left is its own
 * frozen plan, and that is told by its Snapshot.
 */
import { computed, nextTick, ref, useTemplateRef, watch } from 'vue';
import { useI18n } from 'vue-i18n';
import { useMediaQuery } from '@vueuse/core';
import { ChevronDownIcon, ChevronLeftIcon, ChevronRightIcon, XIcon } from '@lucide/vue';
import ReadProblem from '@/shared/layout/ReadProblem.vue';
import { hasReadProblem, useReadRegion } from '@/shared/query/screen-state';
import { RouterLink } from 'vue-router';
import type { Expense } from '@magermoney/domain';
import { addDays, firstOfMonth, lastOfMonth } from '@magermoney/domain';
import {
  AmountLockup,
  Button,
  HeroAmount,
  RowGroup,
  Skeleton,
  type AmountLocale,
} from '@magermoney/ui';
import { CURRENCIES_KEY, useCurrencyRegistry } from '@/modules/currencies';
import {
  RateNote,
  rateNotes,
  type RateGroup,
  ratesKey,
  useDisplayCurrency,
  useRates,
} from '@/modules/rates';
import DayRail from '@/shared/dates/DayRail.vue';
import { formatDay, formatMonthName, type DateLocale } from '@/shared/dates/format';
import { groupExpenses } from '../application/expense-groups';
import { scheduleExpenses, type DatedExpense } from '../application/expense-schedule';
import { useExpenseCategories } from '../application/use-expense-categories';
import { EXPENSES_KEY, useExpenses } from '../application/use-expenses';
import CategoryShares from './CategoryShares.vue';
import ExpenseRow from './ExpenseRow.vue';
import { useToday } from '@/shared/dates/today';

/** Nothing here yet: the way to add stands in the middle, and the bar's own has to go (P-5). */
const emit = defineEmits<{ empty: [empty: boolean] }>();
const { planRates = [] } = defineProps<{ planRates?: RateGroup[] }>();
defineSlots<{ remainder?: (props: { ledgerRates: RateGroup[] }) => unknown }>();

const { t, locale } = useI18n();
const { dtos, isLoaded } = useExpenses();
const { categories } = useExpenseCategories();
const rates = useRates();
const registry = useCurrencyRegistry();
const { current } = useDisplayCurrency();
const wide = useMediaQuery('(min-width: 64rem)');
const showEnded = ref(false);
const showUpcoming = ref(false);

const amountLocale = computed(() => locale.value as AmountLocale);
const uiLocale = computed(() => locale.value as DateLocale);

/* The month being read, as its first day. The segment opens on the current one. */
const today = useToday();
const thisMonth = computed(() => firstOfMonth(today.value));
const month = ref(thisMonth.value);
const isNow = computed(() => month.value === thisMonth.value);
/* Left open over the end of a month, the list of now goes on being the list of now. */
watch(thisMonth, (now, was) => {
  if (month.value === was) month.value = now;
});
/** «декабрь», and the year once it is not this one. */
const monthName = computed(() => {
  const name = formatMonthName(month.value, uiLocale.value);
  const year = month.value.slice(0, 4);
  return year === today.value.slice(0, 4) ? name : `${name} ${year}`;
});

const model = computed(() =>
  groupExpenses(
    dtos.value,
    categories.value,
    rates.table.value,
    registry.value,
    current.value,
    today.value,
    month.value,
  ),
);
const ledgerRates = computed(() =>
  rateNotes(
    rates.rows.value,
    model.value?.groups.flatMap((g) => g.rows.map((r) => r.monthly.currency.code)) ?? [],
    current.value,
    isNow.value ? planRates : undefined,
  ),
);

/* A failed list also answers with no rows, and "no expenses yet" would be a lie
 * about the plan rather than about the request. */
const isEmpty = computed(() => isLoaded.value && dtos.value.length === 0);
watch(isEmpty, (empty) => emit('empty', empty), { immediate: true });
const { state, retry, retrying, refreshFailed } = useReadRegion({
  keys: () => [EXPENSES_KEY, ratesKey(), CURRENCIES_KEY],
  ready: () => isLoaded.value && (isEmpty.value || model.value !== undefined),
});
const unconvertibleNames = computed(() => model.value?.unconvertible.map((e) => e.name).join(', '));
const hasEssential = computed(
  () => model.value?.groups.some((g) => g.rows.some((r) => r.expense.isEssential)) ?? false,
);

/** The category the list is kept to. */
const categoryId = ref<string | null>(null);
const categoryOf = (id: string) => categories.value.find((c) => c.id === id)?.name;
const pickedName = computed(() => (categoryId.value ? categoryOf(categoryId.value) : undefined));
/** One category is the month itself, and there is nothing to choose. */
const canFilter = computed(
  () => (model.value?.groups.length ?? 0) > 1 || categoryId.value !== null,
);
/* Kept on a category that is not there, the list would be empty and nothing would say why. */
watch(model, (now) => {
  if (now && !now.groups.some((g) => g.category.id === categoryId.value)) categoryId.value = null;
});
const sharesOpen = ref(false);
const toggle = useTemplateRef<HTMLButtonElement>('toggle');
const shares = useTemplateRef<HTMLElement>('shares');
/**
 * On a phone the line closes over the answer, and the focus stays on the line.
 * On a wide window it goes to the share that was picked: the button that let it
 * go is no longer there.
 */
async function pick(id: string | null) {
  const picked = shares.value?.querySelector<HTMLElement>('[aria-pressed="true"]');
  categoryId.value = id;
  if (wide.value) {
    if (id === null) picked?.focus();
    return;
  }
  sharesOpen.value = false;
  await nextTick();
  toggle.value?.focus();
}

const kept = (e: Expense) => categoryId.value === null || e.categoryId === categoryId.value;
const schedule = computed(() =>
  scheduleExpenses(
    (model.value?.groups ?? []).flatMap((g) => g.rows).filter((r) => kept(r.expense)),
    (model.value?.upcoming ?? []).filter((r) => kept(r.expense)),
    { today: today.value, month: month.value },
  ),
);
const nothing = computed(() => {
  const { days, yearly, undated, first, done } = schedule.value;
  return days.length + yearly.length + undated.length + first.length + done.length === 0;
});
const listTitle = computed(() =>
  isNow.value ? t('expenses.list.next') : t('expenses.list.month', { month: monthName.value }),
);
/** Only rendered while open: a collapsed list must not answer a row query. */
const ended = computed(() => (model.value?.ended ?? []).filter(kept));
const endedShown = computed(() => (showEnded.value ? ended.value : []));
/** By today's plan it is the next thing to know; by another month's it is only the rest of the plan. */
const laterOpen = computed(() => isNow.value || showUpcoming.value);
const laterShown = computed(() => (laterOpen.value ? schedule.value.later : []));

function stepMonth(by: -1 | 1) {
  month.value =
    by === -1
      ? firstOfMonth(addDays(firstOfMonth(month.value), -1))
      : firstOfMonth(addDays(lastOfMonth(month.value), 1));
}

const prev = useTemplateRef<HTMLButtonElement>('prev');
/** The button goes with the other month, so the focus moves to the ones that turn the months. */
function backToNow() {
  month.value = thisMonth.value;
  prev.value?.focus();
}

/** What the plan says of an expense under its name. */
const about = (e: Expense) => [
  categoryOf(e.categoryId),
  e.isEssential ? t('expenses.essential') : undefined,
];
const day = (date: string) => formatDay(date, uiLocale.value);
/** On the day of its charge. What has not started by today is not in the total over the list. */
const charged = (e: Expense) =>
  isNow.value && e.activeFrom > today.value
    ? [t('expenses.notCounted', { date: day(e.activeFrom) })]
    : about(e);
/**
 * When it enters the total, and when it is first charged, which may be weeks
 * apart. By a month gone by it starts later, and by today it may have started.
 */
const starts = ({ expense: { activeFrom }, next }: DatedExpense) =>
  next === activeFrom
    ? [
        t(next > today.value ? 'expenses.startsCharged' : 'expenses.startedCharged', {
          date: day(next),
        }),
      ]
    : [
        t(activeFrom > today.value ? 'plan.startsOn' : 'expenses.startedOn', {
          date: day(activeFrom),
        }),
        next ? t('expenses.firstCharge', { date: day(next) }) : undefined,
      ];

const STEP =
  'grid size-[44px] place-items-center rounded-full outline-offset-[-2px] transition-colors duration-fast hover:bg-surface-sunken focus-visible:outline-2 focus-visible:outline-ring motion-reduce:transition-none';
</script>

<template>
  <section class="flex flex-col gap-5" data-testid="expenses-segment">
    <div v-if="hasReadProblem(state)" data-testid="expenses-error">
      <ReadProblem
        :state="state"
        :title="t('expenses.error.title')"
        :pending="retrying"
        @retry="retry"
      />
    </div>

    <div v-else-if="state === 'loading'" class="flex flex-col gap-3">
      <Skeleton class="h-48 w-full rounded-xl" />
      <Skeleton class="h-72 w-full rounded-xl" />
    </div>

    <div
      v-else-if="isEmpty"
      class="bg-surface shadow-card mt-4 flex flex-col items-start gap-2 rounded-xl p-5"
      data-testid="expenses-empty"
    >
      <p class="text-base font-semibold">
        {{ t('expenses.empty.title') }}
      </p>
      <p class="text-muted-foreground max-w-prose text-sm">
        {{ t('expenses.empty.body') }}
      </p>
      <Button as-child class="mt-2 h-auto min-h-11 max-w-full rounded-xl px-4 whitespace-normal">
        <RouterLink :to="{ name: 'expense-new' }" data-testid="expenses-add">
          {{ t('expenses.add') }}
        </RouterLink>
      </Button>
    </div>

    <div
      v-else-if="model"
      class="grid grid-cols-[minmax(0,1fr)] gap-x-12 gap-y-2 lg:grid-cols-[24rem_minmax(0,1fr)] lg:items-start"
    >
      <!-- The answers. Beside the list they stay where they are while it scrolls. -->
      <div class="flex min-w-0 flex-col gap-4 lg:sticky lg:gap-5 lg:top-20">
        <div>
          <div class="-mb-2 flex items-center justify-between gap-3">
            <h2 class="text-sm text-muted-foreground" aria-live="polite">
              {{ t('expenses.inMonth', { month: monthName }) }}
            </h2>
            <div class="-me-2 flex shrink-0">
              <button
                ref="prev"
                type="button"
                :class="STEP"
                :aria-label="t('expenses.month.prev')"
                data-testid="expenses-month-prev"
                @click="stepMonth(-1)"
              >
                <ChevronLeftIcon aria-hidden="true" class="size-5" />
              </button>
              <button
                type="button"
                :class="STEP"
                :aria-label="t('expenses.month.next')"
                data-testid="expenses-month-next"
                @click="stepMonth(1)"
              >
                <ChevronRightIcon aria-hidden="true" class="size-5" />
              </button>
            </div>
          </div>
          <HeroAmount
            class="[--hero-size:3rem] lg:[--hero-size:3.5rem]"
            data-testid="expenses-planned"
            :amount="model.planned.toString()"
            variant="out"
            :code="model.planned.currency.code"
            :scale="model.planned.currency.scale"
            :locale="amountLocale"
          />
          <div class="mt-1 flex flex-wrap items-baseline gap-x-3 text-muted-foreground">
            <p v-if="hasEssential" class="text-sm">
              {{ t('expenses.essentialTotal') }}
              <AmountLockup
                data-testid="expenses-essential"
                :amount="model.essential.toString()"
                variant="out"
                :code="model.essential.currency.code"
                :scale="model.essential.currency.scale"
                :locale="amountLocale"
              />
            </p>
            <RateNote
              v-for="group in ledgerRates"
              :key="group.date"
              v-bind="group"
              data-testid="expenses-rate-note"
            />
            <p v-if="refreshFailed" role="status" class="text-xs text-muted-foreground">
              {{ t('readState.refreshFailed') }}
            </p>
          </div>
          <p
            v-if="!isNow"
            class="mt-1 text-xs text-muted-foreground"
            data-testid="expenses-month-note"
          >
            {{ t('expenses.monthNote') }}
          </p>
          <p v-if="model.unconvertible.length > 0" class="mt-1 text-xs text-muted-foreground">
            {{ t('expenses.unconvertible', { names: unconvertibleNames }) }}
          </p>
        </div>

        <slot v-if="isNow" name="remainder" :ledger-rates="ledgerRates" />
        <div v-else>
          <Button
            variant="outline"
            class="min-h-11 rounded-xl px-4"
            data-testid="expenses-month-current"
            @click="backToNow"
          >
            {{ t('expenses.month.current') }}
          </Button>
        </div>

        <section
          v-if="canFilter && wide"
          ref="shares"
          class="flex flex-col gap-2"
          :aria-label="t('expenses.filter.title')"
        >
          <h3 class="text-base font-medium">
            {{ t('expenses.filter.title') }}
          </h3>
          <CategoryShares
            class="rounded-xl bg-surface p-1 shadow-card"
            :groups="model.groups"
            :whole="model.planned"
            :picked="categoryId"
            @pick="pick"
          />
        </section>
      </div>

      <div class="flex min-w-0 flex-col gap-5">
        <section
          v-if="schedule.days.length > 0 || (wide ? categoryId : canFilter)"
          class="flex flex-col lg:gap-2"
          :aria-labelledby="schedule.days.length > 0 ? 'expenses-list-title' : undefined"
        >
          <div class="flex flex-wrap items-center gap-x-3 px-2 min-h-11 lg:px-0">
            <h3
              v-if="schedule.days.length > 0"
              id="expenses-list-title"
              class="text-base font-medium"
            >
              {{ listTitle }}
            </h3>
            <div v-if="canFilter && !wide" class="-me-2 ms-auto flex min-w-0 items-center">
              <button
                ref="toggle"
                type="button"
                class="flex min-h-11 min-w-0 items-center gap-1 rounded-lg px-2 text-start text-sm font-medium wrap-anywhere text-accent-foreground outline-offset-[-2px] focus-visible:outline-2 focus-visible:outline-ring"
                :aria-expanded="sharesOpen"
                aria-controls="expenses-shares"
                data-testid="expenses-filter"
                @click="sharesOpen = !sharesOpen"
              >
                {{ pickedName ?? t('expenses.filter.all') }}
                <ChevronDownIcon
                  aria-hidden="true"
                  class="size-[18px] shrink-0 transition-transform duration-fast ease-out-quart motion-reduce:transition-none"
                  :class="sharesOpen && 'rotate-180'"
                />
              </button>
              <button
                v-if="categoryId"
                type="button"
                :class="STEP"
                :aria-label="t('expenses.filter.reset')"
                data-testid="expenses-filter-reset"
                @click="pick(null)"
              >
                <XIcon aria-hidden="true" class="size-[18px]" />
              </button>
            </div>
            <button
              v-else-if="wide && categoryId"
              type="button"
              class="-me-2 ms-auto flex min-h-11 min-w-0 items-center gap-1.5 rounded-lg px-2 text-start text-sm font-medium wrap-anywhere text-accent-foreground outline-offset-[-2px] focus-visible:outline-2 focus-visible:outline-ring"
              :aria-label="`${pickedName}. ${t('expenses.filter.reset')}`"
              data-testid="expenses-filter-reset"
              @click="pick(null)"
            >
              {{ pickedName }}
              <XIcon aria-hidden="true" class="size-[18px] shrink-0" />
            </button>
          </div>
          <CategoryShares
            v-if="sharesOpen && !wide"
            id="expenses-shares"
            class="mb-2 rounded-xl bg-surface p-1 shadow-card"
            :groups="model.groups"
            :whole="model.planned"
            :picked="categoryId"
            @pick="pick"
          />
          <ul
            v-if="schedule.days.length > 0"
            class="flex flex-col gap-1 rounded-xl bg-surface p-2 shadow-card"
            data-testid="expenses-days"
          >
            <DayRail v-for="d in schedule.days" :key="d.date" :day="d.date">
              <li v-for="r in d.rows" :key="r.expense.id">
                <ExpenseRow v-bind="r" :about="charged(r.expense)" :display="current" />
              </li>
            </DayRail>
          </ul>
        </section>

        <div
          v-if="nothing"
          class="flex flex-col items-start gap-2 rounded-xl bg-surface p-4 shadow-card"
          data-testid="expenses-empty-month"
        >
          <p class="text-sm font-medium">
            {{ isNow ? t('expenses.emptyNow') : t('expenses.emptyMonthBody') }}
          </p>
        </div>

        <RowGroup v-if="schedule.undated.length > 0" :title="t('expenses.list.undated')">
          <li v-for="r in schedule.undated" :key="r.expense.id">
            <ExpenseRow v-bind="r" :about="about(r.expense)" :display="current" />
          </li>
        </RowGroup>

        <RowGroup v-if="schedule.yearly.length > 0" :title="t('expenses.list.yearly')">
          <li v-for="{ next, ...r } in schedule.yearly" :key="r.expense.id">
            <ExpenseRow
              v-bind="r"
              :about="[
                next ? formatDay(next, uiLocale) : categoryOf(r.expense.categoryId),
                r.expense.isEssential ? t('expenses.essential') : undefined,
              ]"
              :display="current"
            />
          </li>
        </RowGroup>

        <RowGroup
          v-if="schedule.first.length > 0"
          :title="t('expenses.list.first')"
          data-testid="expenses-first"
        >
          <li v-for="{ next, ...r } in schedule.first" :key="r.expense.id">
            <ExpenseRow
              v-bind="r"
              :about="[
                categoryOf(r.expense.categoryId),
                next ? t('expenses.firstCharge', { date: day(next) }) : undefined,
              ]"
              :display="current"
            />
          </li>
        </RowGroup>

        <RowGroup
          v-if="schedule.done.length > 0"
          :title="t('expenses.list.done')"
          data-testid="expenses-done"
        >
          <li v-for="r in schedule.done" :key="r.expense.id">
            <ExpenseRow
              v-bind="r"
              :about="[
                categoryOf(r.expense.categoryId),
                r.expense.activeTo
                  ? t('expenses.until', { date: day(r.expense.activeTo) })
                  : undefined,
              ]"
              :display="current"
            />
          </li>
        </RowGroup>

        <div v-if="schedule.later.length > 0" class="flex flex-col gap-2">
          <Button
            v-if="!isNow"
            variant="ghost"
            size="sm"
            class="min-h-11 self-start px-2"
            :aria-expanded="showUpcoming"
            aria-controls="upcoming-expenses"
            data-testid="expenses-upcoming-toggle"
            @click="showUpcoming = !showUpcoming"
          >
            {{
              showUpcoming
                ? t('expenses.upcoming.hide')
                : t('expenses.upcoming.show', { n: schedule.later.length })
            }}
          </Button>
          <RowGroup
            v-show="laterOpen"
            id="upcoming-expenses"
            :title="isNow ? t('plan.later') : undefined"
            data-testid="expenses-later"
          >
            <li v-for="r in laterShown" :key="r.expense.id">
              <ExpenseRow
                :expense="r.expense"
                :monthly="r.monthly"
                :about="starts(r)"
                :display="current"
              />
            </li>
          </RowGroup>
        </div>

        <div v-if="ended.length > 0" class="flex flex-col gap-2">
          <Button
            variant="ghost"
            size="sm"
            class="min-h-11 self-start px-2"
            :aria-expanded="showEnded"
            aria-controls="ended-expenses"
            data-testid="expenses-ended-toggle"
            @click="showEnded = !showEnded"
          >
            {{
              showEnded ? t('expenses.ended.hide') : t('expenses.ended.show', { n: ended.length })
            }}
          </Button>
          <RowGroup v-show="showEnded" id="ended-expenses">
            <li v-for="e in endedShown" :key="e.id">
              <ExpenseRow
                :expense="e"
                :about="[
                  t((e.activeTo ?? '') < today ? 'expenses.endedOn' : 'expenses.endsOn', {
                    date: day(e.activeTo ?? e.activeFrom),
                  }),
                ]"
                :display="current"
                class="opacity-70"
              />
            </li>
          </RowGroup>
        </div>
      </div>
    </div>
  </section>
</template>
