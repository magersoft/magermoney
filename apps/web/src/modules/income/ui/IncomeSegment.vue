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
 */
import { computed, ref, watch } from 'vue';
import { useI18n } from 'vue-i18n';
import ReadProblem from '@/shared/layout/ReadProblem.vue';
import RemainderSkeleton from '@/shared/money/RemainderSkeleton.vue';
import { hasReadProblem, useReadRegion } from '@/shared/query/screen-state';
import { RouterLink } from 'vue-router';
import { Motion } from 'motion-v';
import { netMonthly } from '@magermoney/domain';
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
import { groupIncome } from '../application/income-groups';
import { INCOME_SOURCES_KEY, useIncomeSources } from '../application/use-income-sources';
import { todayIso } from '@/shared/dates/today';

/** Nothing here yet: the way to add stands in the middle, and the bar's own has to go (P-5). */
const emit = defineEmits<{ empty: [empty: boolean] }>();
const { planRates = [] } = defineProps<{ planRates?: RateGroup[] }>();
defineSlots<{ remainder?: (props: { ledgerRates: RateGroup[] }) => unknown }>();

const { t, locale } = useI18n();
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
          <HeroAmount
            class="[--hero-size:3rem] lg:[--hero-size:3.5rem]"
            data-testid="income-net"
            :amount="model.net.toString()"
            variant="in"
            :code="model.net.currency.code"
            :scale="model.net.currency.scale"
            :locale="amountLocale"
          />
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
