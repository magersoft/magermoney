<script setup lang="ts">
/**
 * What the total cannot answer on its own: how much a day there is to spend
 * until the next payday, and what that is a share of.
 */
import { computed } from 'vue';
import { useI18n } from 'vue-i18n';
import { AmountLockup, HeroAmount, type AmountLocale } from '@magermoney/ui';
import type { Money } from '@magermoney/domain';

const { available, days, perDay } = defineProps<{
  /** Null where no account is for spending: then there is no sum for each day to name. */
  available: Money | null;
  days: number | null;
  perDay: Money | null;
}>();
const { t, locale } = useI18n();
const amountLocale = computed(() => locale.value as AmountLocale);
</script>

<template>
  <dl
    v-if="days !== null && perDay && available"
    data-testid="dash-available"
    class="flex flex-wrap items-baseline justify-between gap-x-4 rounded-xl bg-surface px-4 py-3 shadow-card md:py-4"
  >
    <dt class="w-full text-sm text-muted-foreground" data-testid="dash-days">
      {{ days === 0 ? t('dashboard.payday.today') : t('dashboard.payday.days', { n: days }, days) }}
    </dt>
    <dd
      data-testid="dash-per-day"
      class="flex min-w-0 max-w-full flex-wrap items-baseline gap-x-1.5"
    >
      <HeroAmount
        inline
        class="[--hero-size:var(--text-xl)]"
        :amount="perDay.toString()"
        :code="perDay.currency.code"
        :scale="perDay.currency.scale"
        :locale="amountLocale"
      />
      <span class="text-sm">{{ t('dashboard.payday.perDay') }}</span>
    </dd>
    <!-- A line of its own on a narrow phone, whatever the amounts, so hiding them moves nothing. -->
    <dd class="w-full text-sm text-muted-foreground min-[23rem]:w-auto">
      <i18n-t keypath="dashboard.payday.whole" scope="global">
        <template #amount>
          <AmountLockup
            :amount="available.toString()"
            :code="available.currency.code"
            :scale="available.currency.scale"
            :locale="amountLocale"
          />
        </template>
      </i18n-t>
    </dd>
  </dl>
  <RouterLink
    v-else
    :to="{ name: 'plan', query: { tab: 'income' } }"
    data-testid="dash-payday-setup"
    class="inline-flex items-center text-sm text-accent-foreground underline-offset-4 outline-offset-2 hover:underline focus-visible:outline-2 focus-visible:outline-ring pointer-coarse:min-h-11"
  >
    {{ t('dashboard.payday.setup') }}
  </RouterLink>
</template>
