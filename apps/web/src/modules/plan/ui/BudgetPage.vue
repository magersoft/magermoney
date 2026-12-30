<script setup lang="ts">
/**
 * One Budget: what is left of it until the next close, and every Spend it was made of.
 * One that has not started, or is over, has no «left»: there is its limit and its day.
 */
import { computed } from 'vue';
import { PencilIcon } from '@lucide/vue';
import { useRoute, useRouter } from 'vue-router';
import { budgetSpending, isActiveOn, isInBudgetPeriod } from '@magermoney/domain';
import {
  Button,
  HeroAmount,
  SkeletonHead,
  SkeletonRows,
  amountsHidden,
  type AmountLocale,
} from '@magermoney/ui';
import { BUDGETS_KEY, toBudget, useBudgets } from '@/modules/budgets';
import { useCurrencyRegistry } from '@/modules/currencies';
import { formatDay, formatNearDay, type DateLocale } from '@/shared/dates/format';
import { useToday } from '@/shared/dates/today';
import { fitsBar, usePageAction, useRecordTitle } from '@/shared/layout/page-bar';
import ReadProblem from '@/shared/layout/ReadProblem.vue';
import { formatOwnMoney } from '@/shared/money/format';
import { hasReadProblem, useReadRegion } from '@/shared/query/screen-state';
import { underBudget } from '../application/budget-tab';
import { useSpendList } from '../application/use-spend-list';
import LimitBar from './LimitBar.vue';
import SpendList from './SpendList.vue';
import { useSpendWords } from '@/shared/words/spend-words';

const route = useRoute();
const router = useRouter();
const { t, locale } = useSpendWords();
const today = useToday();
const id = computed(() => String(route.params.id));
const { dtos } = useBudgets();
const registry = useCurrencyRegistry();
const dto = computed(() => dtos.value.find((b) => b.id === id.value));
const budget = computed(() => dto.value && toBudget(dto.value, registry.value));
const { state, retry, retrying } = useReadRegion({
  keys: () => [BUDGETS_KEY],
  has: () => dto.value !== undefined,
});
const {
  spends,
  pending,
  period,
  state: listState,
  retry: retryList,
  retrying: retryingList,
  refreshFailed,
} = useSpendList(id);

const uiLocale = computed(() => locale.value as AmountLocale & DateLocale);
useRecordTitle(
  () => dto.value?.name,
  () => t('budgets.detailTitle'),
);
usePageAction(() =>
  dto.value
    ? {
        label: t('spends.page.change'),
        icon: PencilIcon,
        ariaLabel: t('spends.page.edit'),
        onSelect: () => void router.push({ name: 'budget-edit', params: { id: id.value } }),
        testid: 'budget-edit',
      }
    : null,
);

const spending = computed(() => {
  const [of, now, list] = [budget.value, period.value, spends.value];
  if (!of || !now || !list || !isActiveOn(of, today.value)) return null;
  if (list.some((s) => s.budgetAmount === null && isInBudgetPeriod(s, now))) return null;
  const under = list.map((s) => underBudget(s, of));
  return budgetSpending(of, under, now).unwrapOr(null);
});
const over = computed(() => !amountsHidden() && !!spending.value?.over);
/** Why there is no «left», and the day it is about. */
const outside = computed(() => {
  const of = budget.value;
  if (!of || isActiveOn(of, today.value)) return null;
  return of.activeFrom > today.value
    ? t('plan.startsOn', { date: formatDay(of.activeFrom, uiLocale.value) })
    : t('budgets.endedOn', { date: formatDay(of.activeTo ?? of.activeFrom, uiLocale.value) });
});
const until = computed(() => {
  const now = period.value;
  if (!now) return '';
  return t(now.late ? 'spends.expired' : 'spends.until', {
    date: formatNearDay(now.to, uiLocale.value),
  });
});
</script>

<template>
  <section v-if="budget" class="flex flex-col gap-6 pb-8" data-testid="budget-page">
    <header>
      <h1
        class="text-lg font-semibold tracking-[-0.01em] wrap-anywhere hyphens-auto md:text-2xl"
        :class="fitsBar(budget.name) && 'sr-only md:not-sr-only'"
      >
        {{ budget.name }}
      </h1>
      <template v-if="spending">
        <p class="mt-3 text-sm text-muted-foreground">
          {{ t(over ? 'spends.page.over' : 'spends.page.left') }}
        </p>
        <HeroAmount
          class="[--hero-size:3rem]"
          data-testid="budget-left"
          :amount="spending.left.toString()"
          :code="spending.left.currency.code"
          :scale="spending.left.currency.scale"
          :locale="uiLocale"
        />
        <LimitBar class="mt-3" :budget="budget" :spending="spending" />
        <p class="mt-2 text-sm text-pretty text-muted-foreground" data-testid="budget-recorded">
          {{
            t('spends.page.recorded', {
              amount: formatOwnMoney(spending.recorded, uiLocale),
              limit: formatOwnMoney(budget.monthlyLimit, uiLocale),
            })
          }}<br />{{ until }}
        </p>
      </template>
      <template v-else-if="outside || listState !== 'loading'">
        <p class="mt-3 text-sm text-muted-foreground">
          {{ t('spends.page.limit') }}
        </p>
        <HeroAmount
          class="[--hero-size:3rem]"
          data-testid="budget-limit"
          :amount="budget.monthlyLimit.toString()"
          :code="budget.monthlyLimit.currency.code"
          :scale="budget.monthlyLimit.currency.scale"
          :locale="uiLocale"
        />
        <p v-if="outside" class="text-sm text-muted-foreground" data-testid="budget-outside">
          {{ outside }}
        </p>
      </template>
      <template v-else>
        <SkeletonHead label :lines="2" class="mt-3 [--hero-size:3rem]" />
      </template>
    </header>

    <div v-if="hasReadProblem(listState)" data-testid="spends-error">
      <ReadProblem
        :state="listState"
        :title="t('spends.notLoaded')"
        :pending="retryingList"
        @retry="retryList"
      />
    </div>
    <SkeletonRows v-else-if="listState === 'loading'" title lead="day" />
    <template v-else-if="spends && period">
      <p v-if="refreshFailed" role="status" class="text-xs text-muted-foreground">
        {{ t('readState.refreshFailed') }}
      </p>
      <SpendList
        :spends="spends"
        :period="period"
        :budget-code="budget.monthlyLimit.currency.code"
      />
    </template>
    <SpendList
      v-if="!spends && pending.length && period"
      :spends="pending"
      :period="period"
      :budget-code="budget.monthlyLimit.currency.code"
    />
  </section>
  <ReadProblem
    v-else-if="hasReadProblem(state)"
    :state="state"
    :title="t('budgets.error.title')"
    :pending="retrying"
    @retry="retry"
  />
  <div v-else-if="state === 'loading'" class="flex flex-col gap-6">
    <SkeletonHead label :lines="2" class="mt-3 [--hero-size:3rem]" />
    <SkeletonRows title lead="day" />
  </div>
  <div v-else class="mt-10 text-center" data-testid="budget-missing">
    <p class="text-sm text-muted-foreground">
      {{ t('budgets.form.notFound') }}
    </p>
    <Button as-child variant="outline" class="mt-4 min-h-11">
      <RouterLink :to="{ path: '/plan', query: { tab: 'budgets' } }">
        {{ t('budgets.title') }}
      </RouterLink>
    </Button>
  </div>
</template>
