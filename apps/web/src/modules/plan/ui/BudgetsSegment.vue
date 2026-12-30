<script setup lang="ts">
/**
 * The Budgets segment of the Plan: how much more may be spent under the limits until
 * the next close, and each limit with what is left of it.
 *
 * Under the figure stand two sums that are not parts of one another: what has gone from
 * the accounts by their balances, the same number as on Home, and what was recorded
 * under the Budgets. Each says its own day, and nothing here adds them up.
 *
 * The list goes from the largest limit. Hidden, the order would tell which one that is,
 * and it goes by name. A Budget may be kept in a currency that is not the base one, so
 * its row carries its own; the sums are converted, with the footnote saying at which
 * rates, and what the rates cannot price is named. A Budget that has not started and one
 * that is over are in groups of their own, with their limit and their day.
 */
import { computed, ref, shallowRef, useId, watch } from 'vue';
import { RouterLink } from 'vue-router';
import { Motion } from 'motion-v';
import { ChevronDownIcon } from '@lucide/vue';
import { firstDayOf, type Money } from '@magermoney/domain';
import {
  type AmountLocale,
  Button,
  HeroAmount,
  MarkDisc,
  RowGroup,
  SkeletonHead,
  SkeletonRows,
  TransactionRow,
  amountsHidden,
  listStagger,
} from '@magermoney/ui';
import { BUDGETS_KEY, useBudgets } from '@/modules/budgets';
import { CURRENCIES_KEY } from '@/modules/currencies';
import { GoneFromAccounts } from '@/modules/dashboard';
import { rateNotes, ratesKey, useDisplayCurrency, useRates } from '@/modules/rates';
import { useClosableMonth } from '@/modules/snapshots';
import { NO_BUDGET } from '@/modules/spends';
import {
  formatDay,
  formatMonthName,
  formatMonthNameStart,
  formatNearDay,
  type DateLocale,
} from '@/shared/dates/format';
import ReadProblem from '@/shared/layout/ReadProblem.vue';
import SumRow from '@/shared/money/SumRow.vue';
import { hasReadProblem, useReadRegion } from '@/shared/query/screen-state';
import { useBudgetTab } from '../application/use-budget-tab';
import BudgetRow from './BudgetRow.vue';
import TabNotes from './TabNotes.vue';
import { useSpendWords } from '@/shared/words/spend-words';

/** Nothing here yet: the way to add stands in the middle, and the bar's own has to go (P-5). */
const emit = defineEmits<{ empty: [empty: boolean] }>();

const { t, locale } = useSpendWords();
const { dtos, isLoaded } = useBudgets();
const rates = useRates();
const { current } = useDisplayCurrency();
const { closable } = useClosableMonth();
const {
  tab,
  isLoading: spendsLoading,
  missing,
  loose,
  retry: retrySpends,
  retrying: retryingSpends,
  refreshFailed: oldSpends,
} = useBudgetTab();

const amountLocale = computed(() => locale.value as AmountLocale);
const uiLocale = computed(() => locale.value as DateLocale);

/* A failed list also answers with no rows, and "no budgets yet" would be a lie
 * about the plan rather than about the request. */
const isEmpty = computed(() => isLoaded.value && dtos.value.length === 0);
watch(isEmpty, (empty) => emit('empty', empty), { immediate: true });
const { state, retry, retrying, refreshFailed } = useReadRegion({
  keys: () => [BUDGETS_KEY, ratesKey(), CURRENCIES_KEY],
  ready: () => isLoaded.value && (isEmpty.value || tab.value !== undefined),
});

const lines = computed(() => {
  const all = tab.value?.lines ?? [];
  return amountsHidden()
    ? [...all].sort((a, b) => a.budget.name.localeCompare(b.budget.name))
    : all;
});
const notes = computed(() =>
  rateNotes(
    rates.rows.value,
    [
      ...(tab.value?.codes ?? []),
      ...lines.value.map((line) => line.budget.monthlyLimit.currency.code),
    ],
    current.value,
  ),
);
const said = computed(() => ({
  rates: notes.value,
  old: refreshFailed.value || oldSpends.value,
  unpriced: tab.value?.unpriced ?? [],
}));
const day = (date: string) => formatNearDay(date, uiLocale.value);
const until = computed(() => {
  const period = tab.value?.period;
  return period && t(period.late ? 'spends.expired' : 'spends.until', { date: day(period.to) });
});
/** The month that waits for its close, while the limits run on past their day. */
const late = computed(() => {
  const { period, days = 0 } = tab.value ?? {};
  if (!period?.late || !closable.value) return null;
  const first = firstDayOf(closable.value);
  return {
    said: t('spends.late', { month: formatMonthNameStart(first, uiLocale.value), n: days }, days),
    close: t('close.title', { month: formatMonthName(first, uiLocale.value) }),
  };
});

const gone = shallowRef<Money | null>(null);
const showWhy = computed(() => {
  const recorded = tab.value?.recorded;
  if (late.value || !gone.value || !recorded) return false;
  // SumRow rounds each amount separately. The mask must not reveal a match.
  return amountsHidden() || gone.value.round().compare(recorded.round()).unwrapOr(1) !== 0;
});
const whyId = useId();
const whyOpen = ref(false);

const showEnded = ref(false);
/** Only rendered while open: a collapsed list must not answer a row query. */
const endedShown = computed(() => (showEnded.value ? (tab.value?.ended ?? []) : []));
</script>

<template>
  <section class="flex flex-col gap-5" data-testid="budgets-segment">
    <div v-if="hasReadProblem(state)" data-testid="budgets-error">
      <ReadProblem
        :state="state"
        :title="t('budgets.error.title')"
        :pending="retrying"
        @retry="retry"
      />
    </div>

    <div
      v-else-if="state === 'loading' || (spendsLoading && !isEmpty)"
      class="grid grid-cols-[minmax(0,1fr)] gap-x-12 gap-y-4 lg:grid-cols-[24rem_minmax(0,1fr)] lg:items-start"
      data-testid="budgets-loading"
    >
      <div class="flex min-w-0 flex-col gap-4 lg:gap-5">
        <SkeletonHead label :lines="1" class="pt-4 [--hero-size:3rem] lg:[--hero-size:3.5rem]" />
        <SkeletonRows :rows="2" />
      </div>
      <SkeletonRows :rows="4" lead="disc" />
    </div>

    <template v-else>
      <div
        v-if="isEmpty"
        class="bg-surface shadow-card mt-4 flex flex-col items-start gap-2 rounded-xl p-5"
        data-testid="budgets-empty"
      >
        <p class="text-base font-semibold">
          {{ t('budgets.empty.title') }}
        </p>
        <p class="text-muted-foreground max-w-prose text-sm">
          {{ t('budgets.empty.body') }}
        </p>
        <Button as-child class="mt-2 h-auto min-h-11 max-w-full rounded-xl px-4 whitespace-normal">
          <RouterLink :to="{ name: 'budget-new' }" data-testid="budgets-add">
            {{ t('budgets.add') }}
          </RouterLink>
        </Button>
      </div>

      <div
        v-if="isEmpty ? loose : tab"
        :class="
          !isEmpty &&
          'grid grid-cols-[minmax(0,1fr)] gap-x-12 gap-y-5 lg:grid-cols-[24rem_minmax(0,1fr)] lg:items-start'
        "
      >
        <div v-if="!isEmpty" class="flex min-w-0 flex-col gap-4 lg:sticky lg:top-20 lg:gap-5">
          <div class="empty:hidden">
            <template v-if="tab?.left">
              <h2 class="-mb-2 flex min-h-11 items-center text-sm text-muted-foreground">
                {{ t('spends.left') }}
              </h2>
              <HeroAmount
                class="[--hero-size:3rem] lg:[--hero-size:3.5rem]"
                data-testid="budgets-left"
                :amount="tab.left.toString()"
                :code="tab.left.currency.code"
                :scale="tab.left.currency.scale"
                :locale="amountLocale"
              />
              <p class="text-sm text-muted-foreground" data-testid="budgets-until">
                {{ until }}
              </p>
            </template>
            <TabNotes v-bind="said" />
          </div>

          <div v-if="missing === 'spends'" data-testid="spends-error">
            <ReadProblem
              state="failed"
              :title="t('spends.notLoaded')"
              :pending="retryingSpends"
              @retry="retrySpends"
            />
          </div>

          <div
            v-if="late"
            class="flex flex-col gap-3 rounded-xl bg-surface p-4 shadow-card"
            data-testid="budgets-late"
          >
            <p class="text-sm text-pretty">
              {{ late.said }}
            </p>
            <Button as-child class="h-auto min-h-11 w-full rounded-xl px-4 whitespace-normal">
              <RouterLink :to="{ name: 'close-month' }" data-testid="budgets-close">
                {{ late.close }}
              </RouterLink>
            </Button>
          </div>

          <div
            v-if="missing !== 'spends' && (!late || tab?.recorded)"
            class="rounded-xl bg-surface p-1 shadow-card empty:hidden"
            data-testid="budgets-sums"
          >
            <GoneFromAccounts v-if="!late" @told="gone = $event" />
            <SumRow
              v-if="tab?.recorded && tab.period"
              :label="t('spends.recorded')"
              :note="t('spends.since', { date: day(tab.period.recordedFrom) })"
              :amount="tab.recorded"
              variant="out"
              :locale="amountLocale"
              data-testid="budgets-recorded"
            />
            <template v-if="showWhy">
              <Button
                variant="ghost"
                size="sm"
                class="h-auto min-h-11 max-w-full px-2 py-2 whitespace-normal text-muted-foreground"
                :aria-expanded="whyOpen"
                :aria-controls="whyId"
                data-testid="budgets-why"
                @click="whyOpen = !whyOpen"
              >
                {{ t('spends.why') }}
                <ChevronDownIcon
                  aria-hidden="true"
                  class="size-4 shrink-0 transition-transform duration-fast motion-reduce:transition-none"
                  :class="whyOpen && 'rotate-180'"
                />
              </Button>
              <p
                v-show="whyOpen"
                :id="whyId"
                class="px-2 pb-3 text-sm text-pretty text-muted-foreground"
              >
                {{ t('spends.whyBody') }}
              </p>
            </template>
          </div>
        </div>

        <div class="flex min-w-0 flex-col gap-5">
          <template v-if="!isEmpty">
            <p
              v-if="lines.length === 0"
              class="rounded-xl bg-surface p-4 text-sm font-medium shadow-card"
              data-testid="budgets-none-now"
            >
              {{ t('budgets.noLimits') }}
            </p>
            <RowGroup v-else :aria-label="t('budgets.categories')">
              <Motion
                v-for="({ budget, spending }, i) in lines"
                :key="budget.id"
                as="li"
                v-bind="listStagger(i)"
                class="min-w-0"
              >
                <BudgetRow
                  :budget="budget"
                  :spending="spending"
                  :waiting="tab?.pending.has(budget.id) ?? false"
                  :show-code="budget.monthlyLimit.currency.code !== current"
                  :data-testid="`budget-row-${budget.id}`"
                />
              </Motion>
            </RowGroup>
          </template>

          <!-- One of the period is in the list the sums are from; an older one has only its page to be found on. -->
          <RowGroup v-if="loose">
            <li>
              <TransactionRow
                :as="RouterLink"
                :href="`/plan/budgets/${NO_BUDGET}`"
                wrap-title
                :title="t('spends.loose')"
                :category="
                  tab?.pending.has(null)
                    ? t('spends.waiting')
                    : loose === true && tab?.known && tab.period
                      ? t('spends.since', { date: day(tab.period.looseFrom) })
                      : undefined
                "
                :amount="loose === true ? tab?.loose?.toString() : undefined"
                :code="current"
                :scale="tab?.loose?.currency.scale"
                variant="out"
                :locale="amountLocale"
                data-testid="spends-loose"
              />
            </li>
          </RowGroup>

          <TabNotes v-if="isEmpty" v-bind="said" />
          <div v-if="missing === 'older' || (isEmpty && missing)" data-testid="spends-error">
            <ReadProblem
              state="failed"
              :title="t(missing === 'older' ? 'spends.looseNotLoaded' : 'spends.notLoaded')"
              :pending="retryingSpends"
              @retry="retrySpends"
            />
          </div>

          <RowGroup v-if="tab?.later.length" :title="t('plan.later')" data-testid="budgets-later">
            <li v-for="b in tab.later" :key="b.id">
              <TransactionRow
                :as="RouterLink"
                :href="`/plan/budgets/${b.id}`"
                :title="b.name"
                :category="t('plan.startsOn', { date: formatDay(b.activeFrom, uiLocale) })"
                :amount="b.monthlyLimit.toString()"
                :code="b.monthlyLimit.currency.code"
                :scale="b.monthlyLimit.currency.scale"
                :locale="amountLocale"
                :show-code="b.monthlyLimit.currency.code !== current"
                :data-testid="`budget-row-${b.id}`"
              >
                <template #leading>
                  <MarkDisc :emoji="b.icon" :name="b.name" class="size-[40px] text-sm" />
                </template>
              </TransactionRow>
            </li>
          </RowGroup>

          <div v-if="tab?.ended.length" class="flex flex-col gap-2">
            <Button
              variant="ghost"
              size="sm"
              class="min-h-11 self-start px-2"
              :aria-expanded="showEnded"
              aria-controls="ended-budgets"
              data-testid="budgets-ended-toggle"
              @click="showEnded = !showEnded"
            >
              {{
                showEnded
                  ? t('budgets.ended.hide')
                  : t('budgets.ended.show', { n: tab.ended.length })
              }}
            </Button>
            <RowGroup v-show="showEnded" id="ended-budgets">
              <li v-for="b in endedShown" :key="b.id">
                <TransactionRow
                  :as="RouterLink"
                  :href="`/plan/budgets/${b.id}`"
                  :title="b.icon ? `${b.icon} ${b.name}` : b.name"
                  :category="
                    t('budgets.endedOn', { date: formatDay(b.activeTo ?? b.activeFrom, uiLocale) })
                  "
                  :amount="b.monthlyLimit.toString()"
                  :code="b.monthlyLimit.currency.code"
                  :scale="b.monthlyLimit.currency.scale"
                  :locale="amountLocale"
                  :show-code="b.monthlyLimit.currency.code !== current"
                  class="opacity-70"
                  :data-testid="`budget-row-${b.id}`"
                />
              </li>
            </RowGroup>
          </div>
        </div>
      </div>
    </template>
  </section>
</template>
