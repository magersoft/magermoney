<script setup lang="ts">
/**
 * The one number, whether it is more than last time, and what keeps it honest.
 *
 * The line under it answers the question the app is opened with: more or less
 * than at the last close, in words and with the colour of a change, and it leads
 * to Итоги where the rest of the history is. The picture below says why.
 *
 * The oldest rate used to convert a balance or an asset is
 * part of the figure (`RateNote`). So are the balances themselves, written down
 * by hand: the old ones are one press from being put right (`OldBalances`). What could not be priced is named, never left
 * out in silence.
 */
import { computed } from 'vue';
import { useI18n } from 'vue-i18n';
import {
  AmountLockup,
  HeroAmount,
  amountsHidden,
  formatAmountLockup,
  lockupLabel,
  type AmountLocale,
} from '@magermoney/ui';
import type { Money } from '@magermoney/domain';
import { OldBalances, type CapitalSummary } from '@/modules/accounts';
import { RateNote, type RateDay } from '@/modules/rates';
import { usePrivacy } from '@/shared/privacy';
import AmountsToggle from '@/shared/privacy/AmountsToggle.vue';

const { capital, assets, owed, rateDate, onAccounts } = defineProps<{
  capital: CapitalSummary;
  /** The owned things that today's rates cannot price, reported by name. */
  assets: { total: Money; unconvertible: { name: string }[] };
  /** Currencies in debt: subtracted from the total, and absent from the picture below. */
  owed: readonly Money[];
  rateDate: RateDay | undefined;
  /** What of the total is money on the accounts; null while it is on its way. */
  onAccounts: Money | null;
}>();

const { t, locale } = useI18n();
const { tabOnly } = usePrivacy();
const amountLocale = computed(() => locale.value as AmountLocale);

const lockup = (m: Money) => ({
  amount: m.round().toString(),
  code: m.currency.code,
  scale: m.currency.scale,
  locale: amountLocale.value,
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
  <section data-testid="dash-capital" class="flex min-w-0 flex-col gap-1">
    <!-- The end of this row is kept for the button that hides the amounts: 44 px, whatever the text size. -->
    <div class="relative -my-2.5">
      <h2 class="flex min-h-11 items-center pe-[44px] text-base font-medium">
        {{ t('dashboard.capital.total') }}
      </h2>
      <AmountsToggle
        class="absolute -end-3 top-1/2 -translate-y-1/2"
        data-testid="home-hide-amounts"
      />
    </div>
    <HeroAmount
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
    <RateNote
      v-if="rateDate"
      :date="rateDate.date"
      :codes="[rateDate.base]"
      class="pointer-coarse:-my-1.5"
      data-testid="dash-rate-note"
    />
    <OldBalances />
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
