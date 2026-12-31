<script setup lang="ts">
/**
 * The Income segment of the Plan screen: what is coming in, and what used to.
 *
 * Grouped the way the reference groups its report (slide 14) — a heading with
 * the subtotal on its right — and grouped by the only thing that makes two
 * sources plan differently: whether the money has a date on it. Scheduled first,
 * because those are the days the rest of the app counts from.
 *
 * Each source states what it brings in its own currency; the subtotal is the
 * one converted figure, so it carries the footnote saying at which rates and
 * for which day — without it the number is a guess presented as a fact
 * (docs/design/direction.md).
 *
 * The figures are today's. A source that has not started stands in a group of
 * its own with its day and is in no figure; one counts as ended once its
 * `activeTo` is behind today.
 *
 * The large sum is a button: a press opens the same income over a year, a day
 * and an hour, net and before tax (`IncomeTable`). That is for reference, so it
 * is counted beside the plan (`incomeTable` of the domain) and closed again on
 * the next visit.
 */
import { computed, ref, useId, watch } from 'vue';
import ReadProblem from '@/shared/layout/ReadProblem.vue';
import RemainderSkeleton from '@/shared/money/RemainderSkeleton.vue';
import { hasReadProblem, useReadRegion } from '@/shared/query/screen-state';
import { RouterLink } from 'vue-router';
import { ChevronDownIcon } from '@lucide/vue';
import { Motion } from 'motion-v';
import { incomeTable, netMonthly } from '@magermoney/domain';
import {
  type AmountLocale,
  Button,
  HeroAmount,
  RowGroup,
  SkeletonHead,
  SkeletonRows,
  TransactionRow,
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
import { payDaysLabel } from '../domain/labels';
import { toIncomeSource } from '../domain/mappers';
import { groupIncome } from '../application/income-groups';
import { INCOME_SOURCES_KEY, useIncomeSources } from '../application/use-income-sources';
import { todayIso } from '@/shared/dates/today';
import IncomeTable from './IncomeTable.vue';
import { useIncomeTableWords } from './income-table-words';

/** Nothing here yet: the way to add stands in the middle, and the bar's own has to go (P-5). */
const emit = defineEmits<{ empty: [empty: boolean] }>();
const { planRates = [] } = defineProps<{ planRates?: RateGroup[] }>();
defineSlots<{ remainder?: (props: { ledgerRates: RateGroup[] }) => unknown }>();

const { t, locale } = useIncomeTableWords();
const { dtos, isLoaded } = useIncomeSources();
const rates = useRates();
const registry = useCurrencyRegistry();
const { current } = useDisplayCurrency();
const showEnded = ref(false);

const amountLocale = computed(() => locale.value as AmountLocale);
const uiLocale = computed(() => locale.value as DateLocale);
const model = computed(() =>
  groupIncome(dtos.value, rates.table.value, registry.value, current.value, todayIso()),
);
const ledgerRates = computed(() =>
  rateNotes(
    rates.rows.value,
    model.value?.groups.flatMap((g) =>
      g.kind === 'separate' ? [] : g.rows.map((r) => r.net.currency.code),
    ) ?? [],
    current.value,
    planRates,
  ),
);

const tableOpen = ref(false);
const tableId = useId();
const table = computed(() => {
  const display = registry.value.get(current.value);
  if (!tableOpen.value || !rates.table.value || display.isErr()) return undefined;
  const sources = dtos.value.map((dto) => toIncomeSource(dto, registry.value));
  return incomeTable(sources, rates.table.value, display.value, todayIso());
});
/** Only what the note under the sum has not named: income outside the plan is not in that sum. */
const separateRates = computed(() => {
  const own = new Set(ledgerRates.value.flatMap((group) => group.codes));
  const outside = model.value?.groups.find((g) => g.kind === 'separate')?.rows ?? [];
  const codes = outside.map((r) => r.net.currency.code).filter((code) => !own.has(code));
  return rateNotes(rates.rows.value, codes, current.value).filter(
    ({ date }) => !ledgerRates.value.some((group) => group.date === date),
  );
});

const isEmpty = computed(() => isLoaded.value && dtos.value.length === 0);
watch(isEmpty, (empty) => emit('empty', empty), { immediate: true });
const { state, retry, retrying, refreshFailed } = useReadRegion({
  keys: () => [INCOME_SOURCES_KEY, ratesKey(), CURRENCIES_KEY],
  ready: () => isLoaded.value && (isEmpty.value || model.value !== undefined),
});
const unconvertibleNames = computed(() => model.value?.unconvertible.map((s) => s.name).join(', '));
/** Only rendered while open: a collapsed list must not answer a row query. */
const endedShown = computed(() => (showEnded.value ? (model.value?.ended ?? []) : []));
const schedule = (payDays: number[]) => {
  const days = payDaysLabel(payDays);
  return days ? t('income.payDays', { days }) : t('income.irregular');
};
</script>

<template>
  <section class="flex flex-col gap-5" data-testid="income-segment">
    <ReadProblem
      v-if="hasReadProblem(state)"
      :state="state"
      :title="t('readState.income')"
      :pending="retrying"
      @retry="retry"
    />
    <div
      v-else-if="state === 'loading'"
      class="grid grid-cols-[minmax(0,1fr)] gap-x-12 gap-y-4 lg:grid-cols-[24rem_minmax(0,1fr)] lg:items-start"
    >
      <div class="flex min-w-0 flex-col gap-4 lg:gap-5">
        <SkeletonHead label class="pt-4 pb-2 [--hero-size:3rem] lg:[--hero-size:3.5rem]" />
        <RemainderSkeleton captioned />
      </div>
      <div class="flex min-w-0 flex-col gap-5">
        <SkeletonRows title :rows="2" />
        <SkeletonRows title :rows="2" />
      </div>
    </div>

    <div
      v-else-if="isEmpty"
      class="bg-surface shadow-card mt-4 flex flex-col items-start gap-2 rounded-xl p-5"
      data-testid="income-empty"
    >
      <p class="text-base font-semibold">
        {{ t('income.empty.title') }}
      </p>
      <p class="text-muted-foreground max-w-prose text-sm">
        {{ t('income.empty.body') }}
      </p>
      <Button as-child class="mt-2 h-auto min-h-11 max-w-full rounded-xl px-4 whitespace-normal">
        <RouterLink to="/plan/income/new" data-testid="income-add">
          {{ t('income.add') }}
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
            {{ t('income.netTotal') }}
          </h2>
          <button
            type="button"
            class="flex max-w-full items-center gap-2 rounded-xl text-start outline-offset-2 [--hero-size:3rem] focus-visible:outline-2 focus-visible:outline-ring lg:[--hero-size:3.5rem]"
            :aria-expanded="tableOpen"
            :aria-controls="table && tableId"
            data-testid="income-table-toggle"
            @click="tableOpen = !tableOpen"
          >
            <HeroAmount
              class="w-[calc(var(--hero-ems)*var(--hero-size))] min-w-0"
              data-testid="income-net"
              :amount="model.net.toString()"
              variant="in"
              :code="model.net.currency.code"
              :scale="model.net.currency.scale"
              :locale="amountLocale"
            />
            <span
              class="grid size-8 shrink-0 place-items-center rounded-full bg-surface text-accent-foreground ring-1 ring-line-strong ring-inset"
            >
              <ChevronDownIcon
                aria-hidden="true"
                class="size-4 transition-transform duration-base ease-out-quart motion-reduce:transition-none"
                :class="tableOpen && 'rotate-180'"
              />
            </span>
            <span class="sr-only">{{ t('incomeTable.more') }}</span>
          </button>
          <RateNote
            v-for="group in ledgerRates"
            :key="group.date"
            v-bind="group"
            data-testid="income-rate-note"
          />
          <p v-if="refreshFailed" role="status" class="text-xs text-muted-foreground">
            {{ t('readState.refreshFailed') }}
          </p>
          <p v-if="model.unconvertible.length > 0" class="mt-1 text-xs text-muted-foreground">
            {{ t('income.unconvertible', { names: unconvertibleNames }) }}
          </p>
          <IncomeTable
            v-if="table"
            :id="tableId"
            class="mt-2"
            :table="table"
            :rates="separateRates"
          />
        </div>
        <slot name="remainder" :ledger-rates="ledgerRates" />
      </div>

      <div class="flex min-w-0 flex-col gap-5">
        <Motion
          v-for="(g, i) in model.groups"
          :key="g.kind"
          as="div"
          v-bind="listStagger(i)"
          :data-testid="`income-group-${g.kind}`"
        >
          <RowGroup
            :title="t(`income.groups.${g.kind}`)"
            v-bind="g.kind === 'separate' ? {} : { amount: g.total.toString() }"
            variant="in"
            :code="g.total.currency.code"
            :scale="g.total.currency.scale"
            :locale="amountLocale"
          >
            <li v-for="{ source, net } in g.rows" :key="source.id">
              <TransactionRow
                :as="RouterLink"
                :href="`/plan/income/${source.id}`"
                :title="source.name"
                :category="
                  source.separate
                    ? t('income.separate')
                    : source.isPrimary
                      ? `${t('income.primary')} · ${schedule(source.payDays)}`
                      : schedule(source.payDays)
                "
                :amount="net.toString()"
                variant="in"
                :code="net.currency.code"
                :scale="net.currency.scale"
                :locale="amountLocale"
                :show-code="net.currency.code !== current"
                :data-testid="`source-row-${source.id}`"
              />
            </li>
          </RowGroup>
        </Motion>

        <RowGroup v-if="model.later.length > 0" :title="t('plan.later')" data-testid="income-later">
          <li v-for="{ source, net } in model.later" :key="source.id">
            <TransactionRow
              :as="RouterLink"
              :href="`/plan/income/${source.id}`"
              :title="source.separate ? source.name + ' · ' + t('income.separate') : source.name"
              :category="t('plan.startsOn', { date: formatDay(source.activeFrom, uiLocale) })"
              :amount="net.toString()"
              variant="in"
              :code="net.currency.code"
              :scale="net.currency.scale"
              :locale="amountLocale"
              :show-code="net.currency.code !== current"
              :data-testid="`source-row-${source.id}`"
            />
          </li>
        </RowGroup>

        <div v-if="model.ended.length > 0" class="flex flex-col gap-2">
          <Button
            variant="ghost"
            size="sm"
            class="min-h-11 self-start px-2"
            :aria-expanded="showEnded"
            aria-controls="ended-income"
            data-testid="income-ended-toggle"
            @click="showEnded = !showEnded"
          >
            {{
              showEnded ? t('income.ended.hide') : t('income.ended.show', { n: model.ended.length })
            }}
          </Button>
          <RowGroup v-show="showEnded" id="ended-income" :aria-label="t('income.ended.hide')">
            <li v-for="s in endedShown" :key="s.id">
              <TransactionRow
                :as="RouterLink"
                :href="`/plan/income/${s.id}`"
                :title="s.separate ? s.name + ' · ' + t('income.separate') : s.name"
                :category="
                  t('income.periodEnded', {
                    from: formatDay(s.activeFrom, uiLocale),
                    to: formatDay(s.activeTo ?? s.activeFrom, uiLocale),
                  })
                "
                :amount="netMonthly(s).toString()"
                variant="in"
                :code="netMonthly(s).currency.code"
                :scale="netMonthly(s).currency.scale"
                :locale="amountLocale"
                :show-code="netMonthly(s).currency.code !== current"
                class="opacity-70"
                :data-testid="`source-row-${s.id}`"
              />
            </li>
          </RowGroup>
        </div>
      </div>
    </div>
  </section>
</template>
