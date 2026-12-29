<script setup lang="ts">
/** Accounts and no plan: the glass is there, with what fills it, and the way to fill it. */
import { useVesselWords } from './vessel-words';
import { KeyRoundIcon, LightbulbIcon, ListChecksIcon, ShoppingBasketIcon } from '@lucide/vue';
import EmptyVessel from './EmptyVessel.vue';
import HomeAction from './HomeAction.vue';

const { t } = useVesselWords();
const ICONS = [KeyRoundIcon, LightbulbIcon, ShoppingBasketIcon];
</script>

<template>
  <section
    class="bg-surface shadow-card flex min-w-0 flex-col gap-2 rounded-2xl p-4"
    data-testid="dash-vessel"
    data-state="no-plan"
  >
    <h2 class="text-base font-medium">
      {{ t('dashboard.vessel.title.none') }}
    </h2>
    <p class="text-muted-foreground text-sm">
      {{ t('dashboard.vessel.none') }}
    </p>
    <EmptyVessel :icons="ICONS" />
    <HomeAction
      data-testid="vessel-action"
      :icon="ListChecksIcon"
      :label="t('dashboard.vessel.do.plan')"
      :to="{ name: 'plan', query: { tab: 'expenses' } }"
    />
  </section>
</template>
