<script setup lang="ts">
/** Home before the first record: what to begin with, and what each next step adds to it. */
import { useI18n } from 'vue-i18n';
import {
  BanknoteIcon,
  CalendarDaysIcon,
  LandmarkIcon,
  ListChecksIcon,
  WalletIcon,
} from '@lucide/vue';
import AmountsToggle from '@/shared/privacy/AmountsToggle.vue';
import EmptyVessel from './EmptyVessel.vue';
import HomeAction from './HomeAction.vue';

const { t } = useI18n();
const ICONS = [WalletIcon, LandmarkIcon, BanknoteIcon];
const STEPS = [
  { key: 'accounts', icon: WalletIcon },
  { key: 'plan', icon: ListChecksIcon },
  { key: 'payday', icon: CalendarDaysIcon },
] as const;
</script>

<template>
  <section class="flex max-w-xl min-w-0 flex-col gap-2" data-testid="dash-accounts">
    <!-- The end of this row is kept for the button that hides the amounts: 44 px, whatever the text size. -->
    <div class="relative">
      <h2 class="pe-[44px] text-2xl font-semibold text-balance">
        {{ t('dashboard.start.title') }}
      </h2>
      <AmountsToggle class="absolute -end-3 -top-1.5" data-testid="home-hide-amounts" />
    </div>
    <div class="contents" data-testid="dash-accounts-empty">
      <p class="text-muted-foreground text-sm">
        {{ t('dashboard.start.lead') }}
      </p>
      <div class="bg-surface shadow-card mt-2 flex flex-col gap-4 rounded-2xl p-4">
        <EmptyVessel :icons="ICONS" />
        <HomeAction
          :icon="WalletIcon"
          :label="t('readState.firstAccountAction')"
          :to="{ name: 'account-new' }"
        />
        <ol class="flex flex-col gap-2.5 text-sm">
          <li
            v-for="(s, i) in STEPS"
            :key="s.key"
            class="flex items-center gap-3"
            :class="i > 0 && 'text-muted-foreground'"
          >
            <component :is="s.icon" aria-hidden="true" class="size-5 shrink-0" />
            <span>{{ t(`dashboard.start.${s.key}`) }}</span>
          </li>
        </ol>
      </div>
    </div>
  </section>
</template>
