<script setup lang="ts">
/**
 * The one number, whether it is more than last time, and what keeps it honest.
 *
 * The line under it answers the question the app is opened with: more or less
 * than at the last close, in words and with the colour of a change, and it leads
 * to Итоги where the rest of the history is. The picture below says why.
 *
 * The total is summed from every currency at one day's rates, so which day is
 * part of the figure. Rates two days old are normal over a weekend's silence
 * and not after that: then the line stops being quiet. Either way it is the way
 * to the rates. What could not be priced is named, never left out in silence.
 */
import { computed } from 'vue';
import { useI18n } from 'vue-i18n';
import {
  AmountLockup,
  HeroAmount,
  formatAmountLockup,
  plainAmount,
  type AmountLocale,
} from '@magermoney/ui';
import { daysBetween, lastDayOf, type IsoDate, type Money } from '@magermoney/domain';
import { ChevronRightIcon, TrendingDownIcon, TrendingUpIcon, TriangleAlertIcon } from '@lucide/vue';
import type { CapitalSummary } from '@/modules/accounts';
import { todayIso } from '@/modules/rates';
import type { SinceClose } from '@/modules/snapshots';
import { formatDayAndMonth, formatMonthOf, type DateLocale } from '@/shared/dates/format';

/** Rates this many days old no longer pass for today's. */
const STALE_AFTER = 2;

const { capital, assets, owed, rateDate, since } = defineProps<{
  capital: CapitalSummary;
  /** The owned things that today's rates cannot price, reported by name. */
  assets: { total: Money; unconvertible: { name: string }[] };
  /** Currencies in debt: subtracted from the total, and absent from the picture below. */
  owed: readonly Money[];
  rateDate: IsoDate;
  /** The way from the last close to now; null while there is no close to measure from. */
  since: SinceClose | null;
}>();

const { t, locale } = useI18n();
const amountLocale = computed(() => locale.value as AmountLocale);
const dateLocale = computed(() => locale.value as DateLocale);

const stale = computed(() => daysBetween(rateDate, todayIso()) >= STALE_AFTER);

const direction = computed(() => {
  if (!since || since.change.round().isZero()) return 'same';
  return since.change.isNegative() ? 'less' : 'more';
});
/*
 * A close holds the accounts and nothing else. With a flat or a car in the
 * total the line says that it speaks of the accounts, or the two would not add up.
 */
const SENTENCE = {
  more: ['more', 'accountsMore'],
  less: ['less', 'accountsLess'],
  same: ['same', 'accountsSame'],
} as const;
const sentence = computed(
  () => `dashboard.capital.${SENTENCE[direction.value][assets.total.isZero() ? 0 : 1]}`,
);
const sinceWhen = computed(() => {
  if (!since) return '';
  return since.takenOn
    ? t('dashboard.capital.sinceDay', { date: formatDayAndMonth(since.takenOn, dateLocale.value) })
    : t('dashboard.capital.sinceMonth', {
        month: formatMonthOf(lastDayOf(since.month), dateLocale.value),
      });
});

const codes = computed(() =>
  [...new Set(capital.unconvertible.map((a) => a.balance.currency.code))].join(', '),
);
/* An asset has no balance to take a code from, so it is named instead. */
const assetNames = computed(() => assets.unconvertible.map((a) => a.name).join(', '));
const debts = computed(() =>
  owed
    .map((m) =>
      plainAmount(
        formatAmountLockup(m.multiply(-1).toString(), {
          code: m.currency.code,
          scale: m.currency.scale,
          locale: amountLocale.value,
        }),
      ),
    )
    .join(', '),
);
</script>

<template>
  <section data-testid="dash-capital" class="flex min-w-0 flex-col gap-1">
    <h2 class="text-base font-medium">
      {{ t('dashboard.capital.total') }}
    </h2>
    <HeroAmount
      data-testid="capital-total"
      class="[--hero-size:3.5rem] lg:[--hero-size:5.5rem]"
      :amount="capital.total.toString()"
      :code="capital.total.currency.code"
      :scale="capital.total.currency.scale"
      :locale="amountLocale"
    />
    <RouterLink
      v-if="since"
      :to="{ name: 'savings', query: { tab: 'results' } }"
      data-testid="dash-since"
      :data-direction="direction"
      class="-mx-2 flex min-h-11 items-center gap-2 rounded-lg px-2 text-base outline-offset-2 hover:bg-surface-sunken focus-visible:outline-2 focus-visible:outline-ring"
    >
      <component
        :is="direction === 'more' ? TrendingUpIcon : TrendingDownIcon"
        v-if="direction !== 'same'"
        aria-hidden="true"
        class="size-5 shrink-0"
        :class="direction === 'more' ? 'text-positive' : 'text-negative'"
      />
      <span class="min-w-0">
        <i18n-t :keypath="sentence" tag="span" class="font-medium" scope="global">
          <template #amount>
            <AmountLockup
              :class="direction === 'more' ? 'text-positive' : 'text-negative'"
              :amount="since.change.round().amount.abs().toFixed()"
              :code="since.change.currency.code"
              :scale="since.change.currency.scale"
              :locale="amountLocale"
            />
          </template>
        </i18n-t>
        {{ ' ' }}<span class="whitespace-nowrap text-muted-foreground">{{ sinceWhen }}</span>
        <span class="sr-only">. {{ t('dashboard.capital.sinceOpen') }}</span>
      </span>
      <ChevronRightIcon aria-hidden="true" class="size-4 shrink-0 text-muted-foreground" />
    </RouterLink>
    <RouterLink
      :to="{ name: 'rates' }"
      data-testid="dash-rate-note"
      :data-stale="stale || undefined"
      class="-mx-2 flex items-center gap-1.5 self-start rounded-lg px-2 py-1 text-sm pointer-coarse:-my-1.5 outline-offset-2 hover:bg-surface-sunken focus-visible:outline-2 focus-visible:outline-ring pointer-coarse:min-h-11"
      :class="stale ? 'font-medium text-warning' : 'text-muted-foreground'"
    >
      <TriangleAlertIcon v-if="stale" aria-hidden="true" class="size-4 shrink-0" />
      <span>{{
        t(stale ? 'dashboard.capital.rateStale' : 'dashboard.capital.rate', {
          date: formatDayAndMonth(rateDate, dateLocale),
        })
      }}</span>
      <span class="sr-only">. {{ t('dashboard.capital.rateOpen') }}</span>
      <ChevronRightIcon aria-hidden="true" class="size-3.5 shrink-0" />
    </RouterLink>
    <p
      v-if="capital.unconvertible.length > 0"
      class="text-sm text-muted-foreground"
      data-testid="dash-unconvertible"
    >
      {{ t('dashboard.unconvertible', { codes }) }}
    </p>
    <p
      v-if="assets.unconvertible.length > 0"
      class="text-sm text-muted-foreground"
      data-testid="dash-assets-unconvertible"
    >
      {{ t('dashboard.assetsUnconvertible', { names: assetNames }) }}
    </p>
    <p v-if="owed.length > 0" class="text-sm text-muted-foreground" data-testid="dash-owed">
      {{ t('dashboard.capital.owed', { amounts: debts }) }}
    </p>
  </section>
</template>
