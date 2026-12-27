<script setup lang="ts">
/**
 * What the total cannot answer on its own: how much of it is there to spend
 * before the next payday, and what that leaves for a day.
 */
import { computed } from 'vue';
import { useI18n } from 'vue-i18n';
import { AmountLockup, type AmountLocale } from '@magermoney/ui';
import type { Money } from '@magermoney/domain';

const { available, days, perDay } = defineProps<{
  available: Money;
  days: number | null;
  perDay: Money | null;
}>();
const { t, locale } = useI18n();
const amountLocale = computed(() => locale.value as AmountLocale);
</script>

<template>
  <dl
    v-if="days !== null && perDay"
    data-testid="dash-available"
    class="grid grid-cols-2 gap-x-4 rounded-xl bg-surface p-4 shadow-card"
  >
    <div class="flex min-w-0 flex-col gap-1">
      <dt class="text-sm text-muted-foreground">
        {{ t('dashboard.payday.available') }}
      </dt>
      <dd class="mt-auto">
        <AmountLockup
          class="text-lg"
          :amount="available.toString()"
          :code="available.currency.code"
          :scale="available.currency.scale"
          :locale="amountLocale"
        />
      </dd>
    </div>
    <div class="flex min-w-0 flex-col gap-1">
      <dt class="text-sm text-muted-foreground" data-testid="dash-days">
        {{
          days === 0 ? t('dashboard.payday.today') : t('dashboard.payday.days', { n: days }, days)
        }}
      </dt>
      <dd data-testid="dash-per-day" class="mt-auto flex flex-wrap items-baseline gap-x-1.5">
        <AmountLockup
          class="text-lg"
          :amount="perDay.toString()"
          :code="perDay.currency.code"
          :scale="perDay.currency.scale"
          :locale="amountLocale"
        />
        <span class="text-sm text-muted-foreground">{{ t('dashboard.payday.perDay') }}</span>
      </dd>
    </div>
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
