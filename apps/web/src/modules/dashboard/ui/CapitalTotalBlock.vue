<script setup lang="ts">
/**
 * The one number, and what keeps it honest. It is summed from every currency at
 * one day's rates, so the line under it — which day — is part of the figure and
 * not a caption. What could not be priced is named, never left out in silence.
 */
import { computed } from 'vue';
import { useI18n } from 'vue-i18n';
import { HeroAmount, formatAmountLockup, plainAmount, type AmountLocale } from '@magermoney/ui';
import type { Money } from '@magermoney/domain';
import type { CapitalSummary } from '@/modules/accounts';
import { formatDayAndMonth, type DateLocale } from '@/shared/dates/format';

const { capital, assets, owed, rateDate } = defineProps<{
  capital: CapitalSummary;
  /** The owned things that today's rates cannot price, reported by name. */
  assets: { unconvertible: { name: string }[] };
  /** Currencies in debt: subtracted from the total, and absent from the picture below. */
  owed: readonly Money[];
  rateDate: string;
}>();

const { t, locale } = useI18n();
const amountLocale = computed(() => locale.value as AmountLocale);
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
    <p class="text-sm text-muted-foreground" data-testid="dash-rate-note">
      {{
        t('dashboard.capital.rateDate', {
          date: formatDayAndMonth(rateDate, locale as DateLocale),
        })
      }}
    </p>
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
