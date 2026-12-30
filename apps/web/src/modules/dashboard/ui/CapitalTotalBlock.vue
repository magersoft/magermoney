<script setup lang="ts">
/**
 * The one number, what changed it since the last close, and what keeps it
 * honest: how much was put aside and what the rates did, in words, with the
 * colour of a change. Where the two cannot be told apart it is one change.
 * The history behind it is in Итоги.
 *
 * The rates and old balances follow on Home as lines of their own. What could
 * not be priced stays with the total.
 */
import { computed } from 'vue';
import { usePendingDebit } from '@/modules/spends';
import { useI18n } from 'vue-i18n';
import {
  AmountLockup,
  HeroAmount,
  amountsHidden,
  formatAmountLockup,
  lockupLabel,
  type AmountLocale,
} from '@magermoney/ui';
import { lastDayOf, type Money } from '@magermoney/domain';
import type { CapitalSummary } from '@/modules/accounts';
import { formatMonthOf, formatNearDay, type DateLocale } from '@/shared/dates/format';
import { wholeLockup } from '@/shared/money/whole';
import { usePrivacy } from '@/shared/privacy';
import AmountsToggle from '@/shared/privacy/AmountsToggle.vue';
import type { SinceClose } from '../application/build-dashboard';

const { capital, assets, owed, onAccounts, since } = defineProps<{
  capital: CapitalSummary;
  /** The owned things that today's rates cannot price, reported by name. */
  assets: { total: Money; unconvertible: { name: string }[] };
  /** Currencies in debt: subtracted from the total, and absent from the picture below. */
  owed: readonly Money[];
  /** What of the total is money on the accounts; null while it is on its way. */
  onAccounts: Money | null;
  since: SinceClose | null;
}>();

const debit = usePendingDebit();
const { t, locale } = useI18n();
const { tabOnly } = usePrivacy();
const amountLocale = computed(() => locale.value as AmountLocale);

const lockup = (m: Money) => ({ ...wholeLockup(m), locale: amountLocale.value });

const when = computed(() => {
  const before = since?.against;
  if (!before) return '';
  return before.takenOn
    ? t('dashboard.capital.sinceDay', {
        date: formatNearDay(before.takenOn, locale.value as DateLocale),
      })
    : t('dashboard.capital.sinceMonth', {
        month: formatMonthOf(lastDayOf(before.month), locale.value as DateLocale),
      });
});

/** Spent out of what was put aside: a word of its own, with no minus. Hidden, it is not told apart. */
const taken = computed(() => {
  const saved = since?.parts?.saved.round();
  return saved?.isNegative() && !saved.isZero() && !amountsHidden() ? saved.multiply(-1) : null;
});

const codes = computed(() =>
  [...new Set(capital.unconvertible.map((a) => a.balance.currency.code))].join(', '),
);
/* An asset has no balance to take a code from, so it is named instead. */
const assetNames = computed(() => assets.unconvertible.map((a) => a.name).join(', '));
const debts = computed(() =>
  owed
    .map((m) =>
      lockupLabel(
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
  <section data-testid="dash-capital" class="@container/capital flex min-w-0 flex-col gap-1">
    <!-- The end of this row is kept for the button that hides the amounts: 44 px, whatever the text size. -->
    <div class="relative -my-2.5">
      <h2 class="flex min-h-11 items-center pe-[44px] text-base font-medium">
        {{ t('dashboard.capital.total')
        }}<span
          v-if="!amountsHidden() && debit === 'approx'"
          class="ms-2 text-sm text-muted-foreground"
          >{{ t('dashboard.approx') }}</span
        >
      </h2>
      <AmountsToggle
        class="absolute -end-3 top-1/2 -translate-y-1/2"
        data-testid="home-hide-amounts"
      />
    </div>
    <p v-if="!amountsHidden() && debit === 'unpriced'" class="text-sm">
      {{ t('dashboard.waitingPrice') }}
    </p>
    <HeroAmount
      v-else
      data-testid="capital-total"
      class="[--hero-size:3.5rem] lg:[--hero-size:4.25rem]"
      :amount="capital.total.toString()"
      :code="capital.total.currency.code"
      :scale="capital.total.currency.scale"
      :locale="amountLocale"
    />
    <p v-if="tabOnly" class="text-sm text-ink" data-testid="home-amounts-tab-only">
      {{ t('privacy.tabOnly') }}
    </p>
    <!--
      Two lines at every width: with a third one the button of the card goes under the bar at
      320 px, and with another number of them while the amounts are hidden Home would move.
      So the day has a line of its own only where the reasons take one.
    -->
    <p
      v-if="since && debit !== 'unpriced'"
      class="flex min-h-10 flex-wrap content-start gap-x-3.5 text-sm"
      data-testid="dash-since"
    >
      <template v-if="since.parts">
        <span v-if="taken" data-testid="dash-taken"
          >{{ t('dashboard.capital.taken') }} <AmountLockup v-bind="lockup(taken)"
        /></span>
        <span v-else
          >{{ t('dashboard.capital.saved') }}
          <AmountLockup v-bind="lockup(since.parts.saved)" variant="change"
        /></span>
        <span
          >{{ t('dashboard.capital.rates') }}
          <AmountLockup v-bind="lockup(since.parts.rates)" variant="change"
        /></span>
      </template>
      <span v-else-if="since.change"
        >{{ t('dashboard.capital.changed') }}
        <AmountLockup v-bind="lockup(since.change)" variant="change"
      /></span>
      <template v-else>
        {{ t('dashboard.capital.foreignBefore') }}
      </template>
      <span class="text-muted-foreground @min-[22rem]/capital:basis-full">{{ when }}</span>
    </p>
    <!-- Two sums make the one above, so both are said, on the basis each has. -->
    <p
      v-if="onAccounts && !assets.total.isZero()"
      data-testid="dash-made"
      class="text-base text-muted-foreground"
    >
      <i18n-t keypath="dashboard.capital.made" scope="global">
        <template #accounts>
          <AmountLockup v-bind="lockup(onAccounts)" class="whitespace-nowrap text-ink" />
        </template>
        <template #assets>
          <AmountLockup v-bind="lockup(assets.total)" class="whitespace-nowrap text-ink" />
        </template>
      </i18n-t>
    </p>
    <p
      v-if="capital.unconvertible.length > 0"
      class="text-sm text-muted-foreground"
      data-testid="dash-unconvertible"
    >
      {{ t('dashboard.unconvertible', { codes }) }}
    </p>
    <!-- In the words the accounts screen has for it; hidden, it is not told apart (`AccountHero`). -->
    <p
      v-if="capital.unwritten > 0 && !amountsHidden()"
      class="text-sm text-muted-foreground"
      data-testid="dash-unwritten"
    >
      {{ t('accounts.unwritten', { n: capital.unwritten }, capital.unwritten) }}
    </p>
    <p
      v-if="assets.unconvertible.length > 0"
      class="text-sm text-muted-foreground"
      data-testid="dash-assets-unconvertible"
    >
      {{ t('dashboard.assetsUnconvertible', { names: assetNames }) }}
    </p>
    <!-- That there is a debt is an amount too, and so is a place kept empty for it. -->
    <p
      v-if="owed.length > 0 && !amountsHidden()"
      class="text-sm text-muted-foreground"
      data-testid="dash-owed"
    >
      {{ t('dashboard.capital.owed', { amounts: debts }) }}
    </p>
  </section>
</template>
