<script setup lang="ts">
/**
 * The Budgets segment of the Plan screen: the month's limits as a ring split by
 * category, with their total in the middle, and under it the categories, each
 * with its name and its monthly limit.
 *
 * A budget is a limit and nothing more. The app keeps no record of what a
 * category actually cost (ADR 0019), so nothing here is measured against the
 * limit: no bar, no "spent of", no promise of a figure that arrives later. The
 * ring answers the one question the limits can: which categories the month's
 * allowance is spread across, and how unevenly.
 *
 * A budget may be kept in a currency that is not the base one, so each row
 * carries its own; the ring, its legend and the subtotal are converted figures
 * and therefore the ones that need the footnote saying at which rates and for
 * which day. A budget the rates cannot price is named under the total, never
 * drawn as an empty slice.
 */
import { computed, ref } from 'vue';
import { useI18n } from 'vue-i18n';
import ReadProblem from '@/shared/layout/ReadProblem.vue';
import { hasReadProblem, useReadRegion } from '@/shared/query/screen-state';
import { RouterLink } from 'vue-router';
import { Motion } from 'motion-v';
import type { Budget } from '@magermoney/domain';
import {
  AmountLockup,
  Button,
  DonutChart,
  RowGroup,
  Skeleton,
  TransactionRow,
  amountsHidden,
  listStagger,
  type AmountLocale,
  type DonutSegment,
} from '@magermoney/ui';
import { CURRENCIES_KEY, useCurrencyRegistry } from '@/modules/currencies';
import { ratesKey, todayIso, useDisplayCurrency, useRates } from '@/modules/rates';
import { formatDay, formatMonth, type DateLocale } from '@/shared/dates/format';
import { summariseBudgets } from '../application/budget-summary';
import { BUDGETS_KEY, useBudgets } from '../application/use-budgets';

const { t, locale } = useI18n();
const { dtos, isLoaded } = useBudgets();
const rates = useRates();
const registry = useCurrencyRegistry();
const { current } = useDisplayCurrency();
const showEnded = ref(false);
/** The slice picked in the legend, singled out in the ring until picked again. */
const picked = ref<string | null>(null);

const amountLocale = computed(() => locale.value as AmountLocale);
const uiLocale = computed(() => locale.value as DateLocale);
const monthLabel = computed(() => formatMonth(todayIso(), uiLocale.value));

const model = computed(() =>
  summariseBudgets(dtos.value, rates.table.value, registry.value, current.value, todayIso()),
);
/* A failed list also answers with no rows, and "no budgets yet" would be a lie
 * about the plan rather than about the request. */
const isEmpty = computed(() => isLoaded.value && dtos.value.length === 0);
const { state, retry, retrying, refreshFailed } = useReadRegion({
  keys: () => [BUDGETS_KEY, ratesKey(), CURRENCIES_KEY],
  ready: () => isLoaded.value && (isEmpty.value || model.value !== undefined),
});
const unconvertibleNames = computed(() => model.value?.unconvertible.map((b) => b.name).join(', '));
/** Only rendered while open: a collapsed list must not answer a row query. */
const endedShown = computed(() => (showEnded.value ? (model.value?.ended ?? []) : []));
const limit = (b: Budget) => b.monthlyLimit.toString();

/** The float is for drawing only; the legend prints the exact decimal (ADR 0001). Hidden, nothing is drawn. */
const segments = computed<DonutSegment[]>(() =>
  ((!amountsHidden() && model.value?.slices) || []).map(({ budget: b, limit: converted }) => ({
    id: b.id,
    label: b.name,
    value: converted.amount.toNumber(),
    amount: converted.toString(),
    emoji: b.icon ?? undefined,
  })),
);
const pickSlice = (id: string | null) => {
  picked.value = id;
};
</script>

<template>
  <section class="flex flex-col gap-5" data-testid="budgets-segment">
    <h2 class="sr-only">
      {{ t('budgets.title') }}
    </h2>

    <div v-if="hasReadProblem(state)" data-testid="budgets-error">
      <ReadProblem
        :state="state"
        :title="t('budgets.error.title')"
        :pending="retrying"
        @retry="retry"
      />
    </div>

    <div v-else-if="state === 'loading'" class="flex flex-col gap-3">
      <Skeleton class="h-64 w-full rounded-xl" />
      <Skeleton class="h-24 w-full rounded-xl" />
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

    <template v-else-if="model">
      <div class="bg-surface shadow-card rounded-xl p-4">
        <DonutChart
          data-testid="budgets-donut"
          :label="t('budgets.monthly')"
          :amount="model.total.toString()"
          :code="model.total.currency.code"
          :scale="model.total.currency.scale"
          :locale="amountLocale"
          :segments="segments"
          :period="monthLabel"
          :empty-label="t('budgets.noLimits')"
          :active-id="picked"
          :legend-label="t('budgets.byCategory')"
          @update:active-id="pickSlice"
        />
      </div>

      <RowGroup :aria-label="t('budgets.categories')">
        <Motion
          v-for="(b, i) in model.active"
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

      <div class="flex flex-col gap-1">
        <div class="flex items-baseline justify-between gap-3 px-2">
          <span class="text-sm font-medium">{{ t('budgets.total') }}</span>
          <AmountLockup
            data-testid="budgets-total"
            :amount="model.total.toString()"
            :code="model.total.currency.code"
            :scale="model.total.currency.scale"
            :locale="amountLocale"
            class="text-base"
          />
        </div>
        <p class="text-muted-foreground px-2 text-xs" data-testid="budgets-rate-note">
          {{ t('budgets.rateDate', { date: formatDay(rates.date.value, uiLocale) }) }}
          <span v-if="refreshFailed" role="status">· {{ t('readState.refreshFailed') }}</span>
        </p>
        <p v-if="model.unconvertible.length > 0" class="text-muted-foreground px-2 text-xs">
          {{ t('budgets.unconvertible', { names: unconvertibleNames }) }}
        </p>
      </div>

      <div>
        <Button
          as-child
          variant="outline"
          class="h-auto min-h-11 max-w-full rounded-xl px-4 whitespace-normal"
        >
          <RouterLink :to="{ name: 'budget-new' }" data-testid="budgets-add">
            {{ t('budgets.add') }}
          </RouterLink>
        </Button>
      </div>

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
            showEnded ? t('budgets.ended.hide') : t('budgets.ended.show', { n: model.ended.length })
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
    </template>
  </section>
</template>
