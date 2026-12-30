<script setup lang="ts">
/**
 * The Budgets segment of the Plan: what the month's limits come to, what the
 * plan leaves after them, and each limit under its category.
 *
 * A budget is a limit and nothing more. The app keeps no record of what a
 * category actually cost (ADR 0019), so nothing here is measured against the
 * limit: no bar, no "spent of", no promise of a figure that arrives later. The
 * list is the whole breakdown, largest first, so there is no second picture of
 * it. Hidden, the order would tell which limit is the larger, and it goes by
 * name instead.
 *
 * A budget may be kept in a currency that is not the base one, so each row
 * carries its own; the total is converted and therefore needs the footnote
 * saying at which rates and for which day. A budget the rates cannot price is
 * named under the total and stands last. One that has not started is in a group
 * of its own with its day: the total is today's and does not count it.
 */
import { computed, ref, watch } from 'vue';
import { useI18n } from 'vue-i18n';
import ReadProblem from '@/shared/layout/ReadProblem.vue';
import RemainderSkeleton from '@/shared/money/RemainderSkeleton.vue';
import { hasReadProblem, useReadRegion } from '@/shared/query/screen-state';
import { RouterLink } from 'vue-router';
import { Motion } from 'motion-v';
import type { Budget } from '@magermoney/domain';
import {
  type AmountLocale,
  Button,
  HeroAmount,
  RowGroup,
  SkeletonHead,
  SkeletonRows,
  TransactionRow,
  amountsHidden,
  listStagger,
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
import { formatDay, type DateLocale } from '@/shared/dates/format';
import { summariseBudgets } from '../application/budget-summary';
import { BUDGETS_KEY, useBudgets } from '../application/use-budgets';
import { todayIso } from '@/shared/dates/today';

/** Nothing here yet: the way to add stands in the middle, and the bar's own has to go (P-5). */
const emit = defineEmits<{ empty: [empty: boolean] }>();
const { planRates = [] } = defineProps<{ planRates?: RateGroup[] }>();
defineSlots<{ remainder?: (props: { ledgerRates: RateGroup[] }) => unknown }>();

const { t, locale } = useI18n();
const { dtos, isLoaded } = useBudgets();
const rates = useRates();
const registry = useCurrencyRegistry();
const { current } = useDisplayCurrency();
const showEnded = ref(false);

const amountLocale = computed(() => locale.value as AmountLocale);
const uiLocale = computed(() => locale.value as DateLocale);

const model = computed(() =>
  summariseBudgets(dtos.value, rates.table.value, registry.value, current.value, todayIso()),
);
const ledgerRates = computed(() =>
  rateNotes(
    rates.rows.value,
    model.value?.active.map((b) => b.monthlyLimit.currency.code) ?? [],
    current.value,
    planRates,
  ),
);

/* A failed list also answers with no rows, and "no budgets yet" would be a lie
 * about the plan rather than about the request. */
const isEmpty = computed(() => isLoaded.value && dtos.value.length === 0);
watch(isEmpty, (empty) => emit('empty', empty), { immediate: true });
const { state, retry, retrying, refreshFailed } = useReadRegion({
  keys: () => [BUDGETS_KEY, ratesKey(), CURRENCIES_KEY],
  ready: () => isLoaded.value && (isEmpty.value || model.value !== undefined),
});
const unconvertibleNames = computed(() => model.value?.unconvertible.map((b) => b.name).join(', '));
/** Only rendered while open: a collapsed list must not answer a row query. */
const endedShown = computed(() => (showEnded.value ? (model.value?.ended ?? []) : []));
const limit = (b: Budget) => b.monthlyLimit.toString();

const rows = computed<Budget[]>(() => {
  if (!model.value) return [];
  const { active, slices, unconvertible } = model.value;
  return amountsHidden() ? active : [...slices.map((s) => s.budget), ...unconvertible];
});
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
      v-else-if="state === 'loading'"
      class="grid grid-cols-[minmax(0,1fr)] gap-x-12 gap-y-4 lg:grid-cols-[24rem_minmax(0,1fr)] lg:items-start"
    >
      <div class="flex min-w-0 flex-col gap-4 lg:gap-5">
        <SkeletonHead label :lines="0" class="pt-4 [--hero-size:3rem] lg:[--hero-size:3.5rem]" />
        <RemainderSkeleton captioned rated />
      </div>
      <SkeletonRows :rows="4" />
    </div>

    <div
      v-else-if="isEmpty"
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
      v-else-if="model"
      class="grid grid-cols-[minmax(0,1fr)] gap-x-12 gap-y-4 lg:grid-cols-[24rem_minmax(0,1fr)] lg:items-start"
    >
      <div class="flex min-w-0 flex-col gap-4 lg:sticky lg:gap-5 lg:top-20">
        <div>
          <h2 class="-mb-2 flex min-h-11 items-center text-sm text-muted-foreground">
            {{ t('budgets.inMonth') }}
          </h2>
          <HeroAmount
            class="[--hero-size:3rem] lg:[--hero-size:3.5rem]"
            data-testid="budgets-total"
            :amount="model.total.toString()"
            :code="model.total.currency.code"
            :scale="model.total.currency.scale"
            :locale="amountLocale"
          />
          <RateNote
            v-for="group in ledgerRates"
            :key="group.date"
            v-bind="group"
            data-testid="budgets-rate-note"
          />
          <p v-if="refreshFailed" role="status" class="text-xs text-muted-foreground">
            {{ t('readState.refreshFailed') }}
          </p>
          <p v-if="model.unconvertible.length > 0" class="mt-1 text-xs text-muted-foreground">
            {{ t('budgets.unconvertible', { names: unconvertibleNames }) }}
          </p>
        </div>
        <slot name="remainder" :ledger-rates="ledgerRates" />
      </div>

      <div class="flex min-w-0 flex-col gap-5">
        <p
          v-if="rows.length === 0"
          class="rounded-xl bg-surface p-4 text-sm font-medium shadow-card"
          data-testid="budgets-none-now"
        >
          {{ t('budgets.noLimits') }}
        </p>
        <RowGroup v-else :aria-label="t('budgets.categories')">
          <Motion
            v-for="(b, i) in rows"
            :key="b.id"
            as="li"
            v-bind="listStagger(i)"
            class="min-w-0"
          >
            <TransactionRow
              :as="RouterLink"
              :href="`/plan/budgets/${b.id}/edit`"
              :title="b.name"
              :amount="limit(b)"
              :code="b.monthlyLimit.currency.code"
              :scale="b.monthlyLimit.currency.scale"
              :locale="amountLocale"
              :show-code="b.monthlyLimit.currency.code !== current"
              :data-testid="`budget-row-${b.id}`"
            >
              <!-- Hidden at the slot, not inside it: the row lays out around what it is handed. -->
              <template v-if="b.icon" #icon>
                {{ b.icon }}
              </template>
            </TransactionRow>
          </Motion>
        </RowGroup>

        <RowGroup
          v-if="model.later.length > 0"
          :title="t('plan.later')"
          data-testid="budgets-later"
        >
          <li v-for="b in model.later" :key="b.id">
            <TransactionRow
              :as="RouterLink"
              :href="`/plan/budgets/${b.id}/edit`"
              :title="b.name"
              :category="t('plan.startsOn', { date: formatDay(b.activeFrom, uiLocale) })"
              :amount="limit(b)"
              :code="b.monthlyLimit.currency.code"
              :scale="b.monthlyLimit.currency.scale"
              :locale="amountLocale"
              :show-code="b.monthlyLimit.currency.code !== current"
              :data-testid="`budget-row-${b.id}`"
            >
              <template v-if="b.icon" #icon>
                {{ b.icon }}
              </template>
            </TransactionRow>
          </li>
        </RowGroup>

        <div v-if="model.ended.length > 0" class="flex flex-col gap-2">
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
                : t('budgets.ended.show', { n: model.ended.length })
            }}
          </Button>
          <RowGroup v-show="showEnded" id="ended-budgets">
            <li v-for="b in endedShown" :key="b.id">
              <TransactionRow
                :as="RouterLink"
                :href="`/plan/budgets/${b.id}/edit`"
                :title="b.icon ? `${b.icon} ${b.name}` : b.name"
                :category="
                  t('budgets.endedOn', { date: formatDay(b.activeTo ?? b.activeFrom, uiLocale) })
                "
                :amount="limit(b)"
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
  </section>
</template>
