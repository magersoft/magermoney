<script setup lang="ts">
/**
 * What stands first in a row of accounts: a picture of the account's kind on a
 * soft tile of the kind's colour. Always the kind, never a flag or the scheme
 * of a card, so the mark can be read without knowing which of three it is.
 *
 * Decorative on purpose: the kind is written beside it. So it stays its size
 * when the letters are enlarged, and leaves them the room.
 */
import {
  BanknoteIcon,
  ChartCandlestickIcon,
  CreditCardIcon,
  LandmarkIcon,
  PiggyBankIcon,
  WalletIcon,
} from '@lucide/vue';
import type { Component } from 'vue';
import { ACCOUNT_KIND_HUES, type AccountKindName } from './kind-mark';

const { kind } = defineProps<{ kind: AccountKindName }>();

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
    data-slot="account-kind-mark"
    :data-kind="kind"
    aria-hidden="true"
    :style="{ '--mm-kind-hue': ACCOUNT_KIND_HUES[kind] }"
    class="kind-tile grid size-[36px] shrink-0 place-items-center rounded-[12px]"
  >
    <component :is="ICONS[kind]" class="size-[20px]" :stroke-width="1.75" />
  </span>
</template>
