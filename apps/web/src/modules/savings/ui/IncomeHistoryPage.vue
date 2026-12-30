<script setup lang="ts">
import { computed, ref } from 'vue';
import {
  ChevronLeftIcon,
  ChevronRightIcon,
  ChevronDownIcon,
  EyeIcon,
  EyeOffIcon,
} from '@lucide/vue';
import { Money, parseIso, type IncomeYear } from '@magermoney/domain';
import {
  AmountFigure,
  AmountLockup,
  HeroAmount,
  SkeletonHead,
  SkeletonRows,
  amountsHidden,
} from '@magermoney/ui';
import {
  formatDate,
  formatMonthName,
  formatMonthNameStart,
  type DateLocale,
} from '@/shared/dates/format';
import { formatQuote, formatMoney, type MoneyLocale } from '@/shared/money/format';
import { usePageTitle, usePageAction } from '@/shared/layout/page-bar';
import { useAmountsSwitch } from '@/shared/privacy/use-amounts-switch';
import ReadProblem from '@/shared/layout/ReadProblem.vue';
import { hasReadProblem } from '@/shared/query/screen-state';
import { useIncomeHistory } from '../application/use-income-history';
import { useHistoryWords } from './history-words';
import { lockup } from './lockup';
import StoredNote from './StoredNote.vue';
import IncomePlot from './IncomePlot.vue';
import IncomeMonths from './IncomeMonths.vue';

const { t, locale } = useHistoryWords();
const { hide } = useAmountsSwitch();
const title = computed(() => t('results.income.title'));
usePageTitle(title);
usePageAction(() => ({
  label: amountsHidden() ? t('privacy.show') : t('privacy.hide'),
  icon: amountsHidden() ? EyeOffIcon : EyeIcon,
  iconOnly: true,
  onSelect: () => void hide(!amountsHidden()),
}));
const { book, today, current, options, set, state, retry, retrying, refreshFailed, savedAt } =
  useIncomeHistory();
const years = computed(() => book.value?.years ?? []);
const chosen = ref<number>();
const at = computed(() => {
  const i = years.value.findIndex((y) => y.year === chosen.value);
  return i < 0 ? years.value.length - 1 : i;
});
const row = computed(() => years.value[at.value]);
function choose(index: number) {
  const item = years.value[index];
  if (item) chosen.value = item.year;
}
const limited = computed(() => years.value.some((y) => y.sheet && !y.imported));
const separate = computed(() => years.value.some((y) => y.separate.length));
const dates = computed(() => locale.value as DateLocale);
function period(y: IncomeYear) {
  if (y.change) {
    const value = y.change.abs().toDecimalPlaces(1);
    const digits =
      value.isZero() && !y.change.isZero()
        ? locale.value === 'ru'
          ? '<0,1'
          : '<0.1'
        : value.toFixed().replace('.', locale.value === 'ru' ? ',' : '.');
    const sign = y.change.isZero() ? '' : y.change.isNegative() ? '−' : '+';
    return t('annual.compare', { change: sign + digits + ' %', year: y.year - 1 });
  }
  if (y.complete) return t('annual.full');
  const { month, day } = parseIso(today.value);
  let words = t('annual.partial', { count: y.count });
  if (!y.current) return words;
  if (y.count === month) {
    words =
      month === 1
        ? formatDate(today.value, dates.value)
        : formatMonthNameStart(y.months[0]!.date, dates.value) +
          ' – ' +
          formatMonthName(today.value, dates.value);
    if (month === 1 && day > 1)
      words = locale.value === 'ru' ? '1–' + words : words.replace(/\d+$/, '1–' + day);
  }
  return t('annual.ongoing', { period: words });
}
const ongoing = computed(() => {
  const latest = years.value.at(-1);
  return latest?.current ? period(latest) : '';
});
const quote = computed(() => {
  const sheet = row.value?.sheet;
  if (!sheet || amountsHidden() || !['USD', 'EUR'].includes(current.value)) return '';
  const l = locale.value as MoneyLocale;
  const rub = Money.of(sheet.usdRub, { code: 'RUB', kind: 'fiat', scale: 2 });
  return t('annual.quote', {
    year: row.value!.year,
    unit: formatMoney('1', current.value, l, { scale: 0 }),
    price: formatQuote(current.value === 'EUR' ? rub.multiply(sheet.eurUsd) : rub, l),
  });
});
const lines = computed(() => {
  const y = row.value;
  if (!y?.live) return [];
  return [
    { name: t('results.income.own'), total: y.mine },
    ...y.separate,
    ...(y.sheet ? [{ name: t('annual.sheetLine'), total: y.imported }] : []),
  ];
});
</script>

<template>
  <section class="min-w-0 pb-8 wrap-anywhere" data-testid="income-history">
    <h1 class="sr-only mb-5 text-2xl font-semibold md:not-sr-only">
      {{ title }}
    </h1>
    <ReadProblem
      v-if="hasReadProblem(state)"
      :state="state"
      :title="t('results.income.problem')"
      :pending="retrying"
      @retry="retry"
    />
    <div v-else-if="!book" class="space-y-5" data-testid="income-loading">
      <SkeletonHead label /><SkeletonRows title />
    </div>
    <template v-else>
      <StoredNote :failed="refreshFailed" :pending="retrying" :saved-at="savedAt" @retry="retry" />
      <div v-if="!row" class="rounded-xl bg-surface p-5 shadow-card">
        <h2 class="font-semibold">
          {{ t('annual.empty') }}
        </h2>
        <p class="mt-1 text-sm text-muted-foreground">
          {{ t('annual.start') }}
        </p>
      </div>
      <div v-else class="grid grid-cols-1 gap-6 lg:grid-cols-2 lg:gap-12">
        <div class="min-w-0 space-y-5">
          <div>
            <div class="flex flex-wrap items-center justify-between gap-2">
              <div class="flex max-w-full items-center">
                <button
                  class="grid size-[44px] shrink-0 place-items-center rounded-full hover:bg-surface-sunken disabled:text-muted-foreground"
                  :aria-label="t('annual.prev')"
                  :disabled="at === 0"
                  @click="choose(at - 1)"
                >
                  <ChevronLeftIcon class="size-5" aria-hidden="true" />
                </button>
                <label
                  class="relative flex min-h-11 items-center gap-1 text-[min(1.375rem,10vw)] whitespace-nowrap font-semibold text-accent-foreground tabular-nums has-focus-visible:outline-2"
                >
                  {{ row.year }}<ChevronDownIcon class="size-4" aria-hidden="true" />
                  <select
                    class="absolute inset-0 w-full cursor-pointer text-base opacity-0"
                    data-testid="income-year"
                    :aria-label="t('annual.year')"
                    :value="row.year"
                    @change="chosen = Number(($event.target as HTMLSelectElement).value)"
                  >
                    <option v-for="y in years" :key="y.year" :value="y.year">{{ y.year }}</option>
                  </select>
                </label>
                <button
                  class="grid size-[44px] shrink-0 place-items-center rounded-full hover:bg-surface-sunken disabled:text-muted-foreground"
                  :aria-label="t('annual.next')"
                  :disabled="at === years.length - 1"
                  @click="choose(at + 1)"
                >
                  <ChevronRightIcon class="size-5" aria-hidden="true" />
                </button>
              </div>
              <div
                v-if="options.length > 1"
                role="group"
                :aria-label="t('a11y.displayCurrency')"
                class="flex flex-wrap rounded-[24px] bg-surface-sunken p-0.5"
              >
                <button
                  v-for="code in options"
                  :key="code"
                  :aria-pressed="current === code"
                  class="min-h-[44px] min-w-[44px] rounded-full px-[8px] font-mono text-xs"
                  :class="
                    current === code
                      ? 'bg-surface-raised text-accent-foreground shadow-card'
                      : 'text-muted-foreground hover:text-ink'
                  "
                  @click="set(code)"
                >
                  {{ code }}
                </button>
              </div>
            </div>
            <div class="mt-2 space-y-1.5" aria-live="polite" aria-atomic="true">
              <span class="sr-only">{{ row.year }}</span>
              <HeroAmount
                v-if="row.total"
                variant="in"
                v-bind="lockup(row.total, locale)"
                class="[--hero-size:2.5rem] lg:[--hero-size:3.5rem]"
                data-testid="income-total"
              />
              <p v-else>
                {{ row.sheet && !row.imported ? t('annual.limited') : t('results.income.missing') }}
              </p>
              <p class="text-sm text-muted-foreground">
                {{ period(row) }}
              </p>
              <p
                v-if="row.average && row.count > 1"
                class="flex flex-wrap items-baseline gap-x-2 text-sm text-muted-foreground"
              >
                {{ t('annual.average')
                }}<AmountLockup
                  wrap
                  variant="in"
                  class="min-w-0 font-semibold"
                  v-bind="lockup(row.average, locale)"
                />
              </p>
            </div>
          </div>
          <AmountFigure v-if="!amountsHidden()" :label="title">
            <IncomePlot
              :years="years"
              :at="at"
              :caption="period(row)"
              :ongoing="ongoing"
              :code="current"
              @select="choose"
            />
          </AmountFigure>
          <div class="space-y-1 border-t border-line pt-3">
            <div class="flex flex-wrap items-baseline justify-between gap-x-2 font-medium">
              <h2>{{ t('annual.total', { year: years[0]!.year }) }}</h2>
              <AmountLockup
                v-if="book.total"
                wrap
                variant="in"
                class="min-w-0 text-sm font-semibold"
                v-bind="lockup(book.total, locale)"
              />
              <span v-else class="text-sm">{{
                limited ? t('annual.limited') : t('results.income.missing')
              }}</span>
            </div>
            <p class="text-sm text-muted-foreground">
              {{ separate ? t('annual.both') : t('annual.about') }}
            </p>
            <p
              v-if="
                !amountsHidden() &&
                !limited &&
                current !== 'RUB' &&
                years.some((y) => y.sheet) &&
                years.some((y) => y.live)
              "
              class="text-xs text-muted-foreground"
            >
              {{ t('annual.conversion') }}
            </p>
          </div>
          <section class="space-y-2" data-testid="year-income">
            <h2 v-if="row.live" class="font-medium">
              {{ t('annual.sources', { year: row.year }) }}
            </h2>
            <dl
              v-if="lines.length"
              class="divide-y divide-line rounded-xl bg-surface px-3 text-sm shadow-card"
            >
              <div
                v-for="(line, i) in lines"
                :key="i"
                class="flex min-h-12 flex-wrap items-center justify-between gap-x-2 py-2"
              >
                <dt>{{ line.name }}</dt>
                <dd class="min-w-0">
                  <AmountLockup
                    v-if="line.total"
                    wrap
                    variant="in"
                    class="font-semibold"
                    v-bind="lockup(line.total, locale)"
                  /><span v-else>{{
                    row.sheet && i === lines.length - 1
                      ? t('annual.unavailable', { code: current })
                      : t('results.income.missing')
                  }}</span>
                </dd>
              </div>
            </dl>
            <p v-if="row.sheet" class="text-sm text-muted-foreground">
              {{ t('annual.sheet') }} {{ quote }}
            </p>
            <p v-if="row.live && !amountsHidden()" class="text-sm text-muted-foreground">
              {{ t('annual.daily') }}
            </p>
          </section>
        </div>
        <IncomeMonths :key="row.year + String(amountsHidden())" :row="row" :code="current" />
      </div>
    </template>
  </section>
</template>
