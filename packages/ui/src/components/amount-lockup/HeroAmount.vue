<script setup lang="ts">
/**
 * The one amount a screen is about, as large as the room it has. A dollar
 * balance and the same money in roubles differ by four characters, and a fixed
 * size either wastes the short one or cuts the long one, so the size follows
 * the length: `--hero-size` is the ceiling, the container's width is the limit.
 *
 * It is never counted up and never fades in: the figure is what the screen was
 * opened for, and it is there with the first frame.
 */
import { computed } from 'vue';
import AmountLockup from './AmountLockup.vue';
import { amountEms, formatAmountLockup, type AmountLocale } from './format-amount';

const props = withDefaults(
  defineProps<{ amount: string; code: string; scale?: number; locale?: AmountLocale }>(),
  { scale: 2, locale: 'en' },
);
const ems = computed(() =>
  amountEms(
    formatAmountLockup(props.amount, {
      code: props.code,
      scale: props.scale,
      locale: props.locale,
    }),
  ),
);
</script>

<template>
  <span data-slot="hero-amount" class="@container block w-full">
    <AmountLockup
      :amount="props.amount"
      :code="props.code"
      :scale="props.scale"
      :locale="props.locale"
      class="text-[length:min(var(--hero-size,3.5rem),calc(100cqi/var(--hero-ems)))] leading-[1.1] tracking-[-0.03em] whitespace-nowrap"
      :style="{ '--hero-ems': ems.toFixed(2) }"
    />
  </span>
</template>
