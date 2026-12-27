<script setup lang="ts">
/**
 * The one amount a screen is about, as large as the room it has. A dollar
 * balance and the same money in roubles differ by four characters, and a fixed
 * size either wastes the short one or cuts the long one, so the size follows
 * the length: `--hero-size` is the ceiling, the container's width is the limit.
 *
 * It is never counted up and never fades in: the figure is what the screen was
 * opened for, and it is there with the first frame.
 *
 * `inline` is the same fitting for a figure inside a card: it takes the room its
 * length asks for, words may follow it on the line, and it gets smaller only when
 * the whole line is too short for it.
 */
import { computed, type HTMLAttributes } from 'vue';
import { cn } from '../../lib/utils';
import AmountLockup from './AmountLockup.vue';
import { amountEms, formatAmountLockup, type AmountLocale } from './format-amount';

const props = withDefaults(
  defineProps<{
    amount: string;
    code: string;
    scale?: number;
    locale?: AmountLocale;
    variant?: 'balance' | 'change';
    inline?: boolean;
    class?: HTMLAttributes['class'];
  }>(),
  { scale: 2, locale: 'en', variant: 'balance', inline: false, class: '' },
);
const ems = computed(() =>
  amountEms(
    formatAmountLockup(props.amount, {
      code: props.code,
      scale: props.scale,
      locale: props.locale,
      signed: props.variant === 'change',
    }),
  ),
);
</script>

<template>
  <span
    data-slot="hero-amount"
    :class="
      cn(
        '@container block',
        props.inline ? 'w-[calc(var(--hero-ems)*var(--hero-size))] max-w-full min-w-0' : 'w-full',
        props.class,
      )
    "
    :style="{ '--hero-ems': ems.toFixed(2) }"
  >
    <AmountLockup
      :amount="props.amount"
      :code="props.code"
      :scale="props.scale"
      :locale="props.locale"
      :variant="props.variant"
      class="text-[length:min(var(--hero-size,3.5rem),calc(100cqi/var(--hero-ems)))] whitespace-nowrap"
      :class="props.inline ? '' : 'leading-[1.1] tracking-[-0.03em]'"
    />
  </span>
</template>
