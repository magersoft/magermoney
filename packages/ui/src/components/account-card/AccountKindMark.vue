<script setup lang="ts">
import {
  BanknoteIcon,
  ChartCandlestickIcon,
  CreditCardIcon,
  LandmarkIcon,
  PiggyBankIcon,
  WalletIcon,
} from '@lucide/vue';
import type { Component } from 'vue';
import { cardFillStyle, type CardFill } from './palette';
import type { AccountKindName } from './kind-mark';

const { kind, fill = undefined } = defineProps<{ kind: AccountKindName; fill?: CardFill }>();

const ICONS: Record<AccountKindName, Component> = {
  bank_account: LandmarkIcon,
  card: CreditCardIcon,
  deposit: PiggyBankIcon,
  broker: ChartCandlestickIcon,
  crypto_wallet: WalletIcon,
  cash: BanknoteIcon,
};
</script>

<template>
  <span
    v-if="fill"
    data-slot="account-kind-mark"
    :data-kind="kind"
    aria-hidden="true"
    :style="cardFillStyle(fill)"
    class="border border-card-edge bg-card-fill text-card-ink card-gloss grid w-[54px] h-[36px] shrink-0 place-items-center rounded-[12px]"
  >
    <component :is="ICONS[kind]" class="size-[20px]" :stroke-width="1.75" />
  </span>
  <component :is="ICONS[kind]" v-else aria-hidden="true" :size="18" :stroke-width="1.75" />
</template>
