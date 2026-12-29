<script setup lang="ts">
/** One month by category. The date describes a row; it does not decide where it stands. */
import { computed, nextTick, ref, useTemplateRef, watch } from 'vue';
import { useI18n } from 'vue-i18n';
import { ChevronLeftIcon, ChevronRightIcon, ChevronDownIcon } from '@lucide/vue';
import { useBudgets, BUDGETS_KEY } from '@/modules/budgets';
import { sharesOf } from './shares';
import ReadProblem from '@/shared/layout/ReadProblem.vue';
import { hasReadProblem, useReadRegion } from '@/shared/query/screen-state';
import { RouterLink } from 'vue-router';
import type { Expense } from '@magermoney/domain';
import { addDays, firstOfMonth, lastOfMonth } from '@magermoney/domain';
import {
  AmountLockup,
  Button,
  AmountFigure,
  TransactionRow,
  amountsHidden,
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

import { formatDay, formatMonthName, type DateLocale } from '@/shared/dates/format';
import { groupExpenses } from '../application/expense-groups';
import { chargeFrom, scheduleExpenses, type DatedExpense } from '../application/expense-schedule';
import {
  EXPENSE_CATEGORIES_KEY,
  useExpenseCategories,
} from '../application/use-expense-categories';
import { EXPENSES_KEY, useExpenses } from '../application/use-expenses';
import CategoryShares from './CategoryShares.vue';
import ExpenseTools from './ExpenseTools.vue';
import ExpenseRow from './ExpenseRow.vue';
import { useToday } from '@/shared/dates/today';

/** Nothing here yet: the way to add stands in the middle, and the bar's own has to go (P-5). */
const emit = defineEmits<{ empty: [empty: boolean] }>();
const { planRates = [] } = defineProps<{ planRates?: RateGroup[] }>();
defineSlots<{ remainder?: (props: { ledgerRates: RateGroup[] }) => unknown }>();

const { t, locale } = useI18n();
const { dtos, isLoaded } = useExpenses();
const { categories, loaded } = useExpenseCategories();
const budgets = useBudgets();
const rates = useRates();
const registry = useCurrencyRegistry();
const { current } = useDisplayCurrency();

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
    { budgets: budgets.budgets.value, hidden: amountsHidden() },
  ),
);
const ledgerRates = computed(() =>
  rateNotes(
    rates.rows.value,
    model.value?.groups.flatMap((g) => [
      ...g.rows.map((r) => r.monthly.currency.code),
      ...g.limits.map((b) => b.monthlyLimit.currency.code),
    ]) ?? [],
    current.value,
    isNow.value ? planRates : undefined,
  ),
);

/* A failed list also answers with no rows, and "no expenses yet" would be a lie
 * about the plan rather than about the request. */
const isEmpty = computed(
  () =>
    isLoaded.value &&
    budgets.isLoaded.value &&
    dtos.value.length === 0 &&
    budgets.budgets.value.length === 0,
);
watch(isEmpty, (empty) => emit('empty', empty), { immediate: true });
const { state, retry, retrying, refreshFailed } = useReadRegion({
  keys: () => [EXPENSES_KEY, EXPENSE_CATEGORIES_KEY, BUDGETS_KEY, ratesKey(), CURRENCIES_KEY],
  ready: () =>
    isLoaded.value &&
    loaded.value &&
    budgets.isLoaded.value &&
    (isEmpty.value || model.value !== undefined),
});
const unconvertibleNames = computed(() => model.value?.unconvertible.map((e) => e.name).join(', '));
const hasEssential = computed(
  () => model.value?.groups.some((g) => g.rows.some((r) => r.expense.isEssential)) ?? false,
);

const groups = computed(() =>
  model.value
    ? sharesOf(model.value.groups, model.value.planned, amountsHidden(), t('expenses.limits'))
    : [],
);
const categoryId = ref<string | null>(null);
const folded = ref(new Set<string>());
const blocks = useTemplateRef<HTMLElement>('blocks');
watch(groups, (now) => {
  if (!now.some((g) => g.id === categoryId.value && g.priced) || amountsHidden())
    categoryId.value = null;
});
function fold(id: string) {
  if (folded.value.has(id)) folded.value.delete(id);
  else folded.value.add(id);
}
async function pick(id: string, jump = false) {
  if (!groups.value.some((g) => g.id === id && g.priced) || amountsHidden()) {
    fold(id);
    return;
  }
  categoryId.value = categoryId.value === id && !jump ? null : id;
  folded.value.delete(id);
  if (jump) {
    await nextTick();
    const heading = blocks.value?.querySelector<HTMLElement>(
      `[data-testid="expenses-share-${id}"]`,
    );
    heading?.focus({ preventScroll: true });
    heading?.scrollIntoView?.({ block: 'nearest' });
  }
}
const tools = useTemplateRef('tools');
const firstAnnual = computed(() =>
  groups.value.find(
    (g) => !folded.value.has(g.id) && g.rows.some((r) => r.expense.period === 'yearly'),
  ),
);
const collapsed = computed(() => groups.value.every((g) => folded.value.has(g.id)));
function foldAll() {
  folded.value = new Set(collapsed.value ? [] : groups.value.map((g) => g.id));
}

const schedule = computed(() =>
  scheduleExpenses(
    groups.value.flatMap((g) => g.rows),
    [],
    { today: today.value, month: month.value },
  ),
);
const ended = computed(() => model.value?.ended ?? []);
const endedShown = computed(() => (showEnded.value ? ended.value : []));
const laterOpen = computed(() => isNow.value || showUpcoming.value);
const laterShown = computed(() =>
  laterOpen.value
    ? model.value?.upcoming.map((r) => ({
        ...r,
        next: chargeFrom(r.expense, r.expense.activeFrom),
      }))
    : [],
);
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

const day = (date: string) => formatDay(date, uiLocale.value);
const captions = computed(() => {
  const notes = new Map<Expense, string>();
  const plan = schedule.value;
  for (const { date, rows } of plan.days) for (const r of rows) notes.set(r.expense, day(date));
  for (const { expense, next } of plan.yearly) if (next) notes.set(expense, day(next));
  for (const { expense, next } of plan.first)
    if (next) notes.set(expense, t('expenses.firstCharge', { date: day(next) }));
  for (const { expense } of plan.done)
    if (expense.activeTo) notes.set(expense, t('expenses.until', { date: day(expense.activeTo) }));
  return notes;
});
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
      <ExpenseTools :categories="categories" :expenses="dtos" :order="[]" :collapsed="false" />
    </div>

    <div
      v-else-if="model"
      class="grid grid-cols-[minmax(0,1fr)] gap-x-12 gap-y-2 lg:grid-cols-[24rem_minmax(0,1fr)] lg:items-start"
    >
      <!-- The answers. Beside the list they stay where they are while it scrolls. -->
      <div class="month-summary flex min-w-0 flex-col gap-4 lg:sticky lg:gap-5 lg:top-20">
        <div>
          <div class="flex items-center justify-between gap-3">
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
          <div class="month-drawing relative">
            <AmountFigure
              v-if="groups.some((g) => g.priced)"
              :label="t('expenses.inMonth', { month: monthName })"
              class="mx-auto aspect-square max-w-60 rounded-full"
            >
              <CategoryShares
                :groups="groups"
                :whole="model.planned"
                :picked="categoryId"
                @pick="pick($event, true)"
              />
            </AmountFigure>
            <p
              v-if="categoryId || amountsHidden() || !groups.some((g) => g.priced)"
              class="text-center text-sm"
            >
              <template v-if="groups.length && !groups.some((g) => g.priced)">
                {{ t('expenses.noRate') }}
              </template>
              <template v-else>
                {{ t('expenses.whole') }}
                <AmountLockup
                  data-testid="expenses-planned"
                  wrap
                  :amount="model.planned.toString()"
                  variant="out"
                  :code="current"
                  :scale="model.planned.currency.scale"
                  :locale="amountLocale"
                />
              </template>
            </p>
          </div>
          <div
            class="month-notes mt-1 flex flex-wrap justify-center items-baseline gap-x-3 text-muted-foreground"
          >
            <p
              v-if="
                hasEssential &&
                !model.unconvertible.some((e) => 'isEssential' in e && e.isEssential)
              "
              class="text-sm"
            >
              {{ t('expenses.essentialTotal') }}
              <AmountLockup
                wrap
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
      </div>
      <div class="flex min-w-0 flex-col gap-2" :class="tools?.selecting && 'pb-[50dvh]'">
        <ExpenseTools
          ref="tools"
          :categories="categories"
          :expenses="dtos"
          :order="groups.map((g) => g.id)"
          :collapsed="collapsed"
          @fold="foldAll"
        />
        <p
          v-if="!groups.length"
          class="rounded-xl bg-surface p-4 text-sm"
          data-testid="expenses-empty-month"
        >
          {{ isNow ? t('expenses.emptyNow') : t('expenses.emptyMonthBody') }}
        </p>
        <div ref="blocks" data-testid="expenses-blocks" class="flex flex-col gap-3">
          <section
            v-for="g in groups"
            :key="g.id"
            class="rounded-xl bg-surface px-2 shadow-card"
            :class="categoryId === g.id && 'outline-2 outline-ring'"
          >
            <div class="flex items-center">
              <h3 class="min-w-0 flex-1">
                <button
                  type="button"
                  class="flex min-h-12 w-full scroll-mt-24 scroll-mb-28 flex-wrap items-baseline gap-x-2 rounded-lg px-2 py-3 text-start text-sm font-semibold wrap-anywhere focus-visible:outline-2 focus-visible:outline-ring"
                  :aria-pressed="!amountsHidden() && g.priced ? categoryId === g.id : undefined"
                  :aria-expanded="amountsHidden() || !g.priced ? !folded.has(g.id) : undefined"
                  :data-testid="'expenses-share-' + g.id"
                  @click="pick(g.id)"
                >
                  <span class="min-w-0"
                    ><span
                      v-if="!amountsHidden() && g.share"
                      aria-hidden="true"
                      :style="g.tint"
                      class="me-2 inline-block size-2.5 rounded-full bg-segment"
                    ></span
                    >{{ g.category.icon }} {{ g.name }}</span
                  >
                  <span
                    v-if="!amountsHidden() && g.priced && !model.planned.isZero()"
                    class="text-xs font-medium text-muted-foreground"
                    >{{ g.percent }}</span
                  >
                  <AmountLockup
                    v-if="g.priced"
                    class="ms-auto"
                    wrap
                    :variant="g.limits.length ? 'balance' : 'out'"
                    :amount="g.total.toString()"
                    :code="current"
                    :scale="g.total.currency.scale"
                    :locale="amountLocale"
                  />
                  <span v-else class="ms-auto text-xs">{{ t('expenses.noRate') }}</span>
                </button>
              </h3>
              <button
                type="button"
                :class="STEP"
                :aria-label="g.name"
                :aria-expanded="!folded.has(g.id)"
                :data-testid="'expenses-fold-' + g.id"
                @click="fold(g.id)"
              >
                <ChevronDownIcon class="size-4" :class="!folded.has(g.id) && 'rotate-180'" />
              </button>
            </div>
            <ul v-if="!folded.has(g.id)" class="border-t border-border">
              <li v-for="{ expense } in g.rows" :key="expense.id">
                <ExpenseRow
                  :expense="expense"
                  :selecting="tools?.selecting ?? false"
                  :checked="tools?.selected.has(expense.id) ?? false"
                  :display="current"
                  :about="[
                    captions.get(expense),
                    expense.isEssential ? t('expenses.essential') : undefined,
                  ]"
                  @toggle="tools?.toggle(expense.id)"
                />
              </li>
              <li v-for="b in g.limits" :key="b.id">
                <TransactionRow
                  :as="RouterLink"
                  :href="`/plan/budgets/${b.id}/edit`"
                  :title="b.name"
                  wrap-title
                  :amount="b.monthlyLimit.toString()"
                  :code="b.monthlyLimit.currency.code"
                  :scale="b.monthlyLimit.currency.scale"
                  :locale="amountLocale"
                  :show-code="b.monthlyLimit.currency.code !== current"
                  :data-testid="`budget-row-${b.id}`"
                />
              </li>
            </ul>
            <p v-if="g === firstAnnual" class="px-2 pb-3 text-xs text-muted-foreground">
              {{ t('expenses.twelfth') }}
            </p>
          </section>
        </div>
        <div v-if="model.upcoming.length > 0" class="flex flex-col gap-2">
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
                : t('expenses.upcoming.show', { n: model.upcoming.length })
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
                :selecting="tools?.selecting ?? false"
                :checked="tools?.selected.has(r.expense.id) ?? false"
                :about="starts(r)"
                :display="current"
                @toggle="tools?.toggle(r.expense.id)"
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
                :selecting="tools?.selecting ?? false"
                :checked="tools?.selected.has(e.id) ?? false"
                :about="[
                  t((e.activeTo ?? '') < today ? 'expenses.endedOn' : 'expenses.endsOn', {
                    date: day(e.activeTo ?? e.activeFrom),
                  }),
                ]"
                :display="current"
                class="opacity-70"
                @toggle="tools?.toggle(e.id)"
              />
            </li>
          </RowGroup>
        </div>
      </div>
    </div>
  </section>
</template>

<style scoped>
/* With both browser bars up, share the first row with the remainder. Large
   type gets the whole width back. */
@media (max-height: 710px) {
  @container plan (min-width: 21rem) and (max-width: 46rem) {
    .month-summary {
      display: grid;
      grid-template-columns: minmax(0, 1.08fr) minmax(0, 1fr);
      gap: 0 12px;
      align-items: center;
    }
    .month-summary > div:first-child {
      display: contents;
    }
    .month-summary > div:first-child > :first-child {
      grid-column: 1 / -1;
    }
    .month-drawing {
      grid-row: 2 / span 2;
    }
    .month-notes {
      grid-column: 2;
      justify-content: start;
    }
  }
}
</style>
