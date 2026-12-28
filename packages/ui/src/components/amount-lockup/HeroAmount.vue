<script setup lang="ts">
/**
 * The one amount a screen is about, as large as the room it has. A dollar
 * balance and the same money in roubles differ by four characters, and a fixed
 * size either wastes the short one or cuts the long one, so the size follows
 * the length: `--hero-size` is the ceiling, the container's width is the limit.
 *
 * The block is as high as the ceiling whatever the size came out, so the screen
 * under it stays where it is when the amounts are hidden or the currency changes.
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
import {
  amountEms,
  formatAmountLockup,
  signOf,
  type AmountLocale,
  type AmountVariant,
} from './format-amount';

const props = withDefaults(
  defineProps<{
    amount: string;
    code: string;
    scale?: number;
    locale?: AmountLocale;
    /** Repeats the code after the number, when the sign is shared on screen. */
    showCode?: boolean;
    variant?: AmountVariant;
    inline?: boolean;
    class?: HTMLAttributes['class'];
  }>(),
  { scale: 2, locale: 'en', showCode: false, variant: 'balance', inline: false, class: '' },
);
const ems = computed(() =>
  amountEms(
    formatAmountLockup(props.amount, {
      code: props.code,
      scale: props.scale,
      locale: props.locale,
      showCode: props.showCode,
      ...signOf(props.variant),
    }),
  ),
);
</script>

<template>
  <span
    data-slot="hero-amount"
    :class="
      cn(
        '@container',
        props.inline
          ? 'block w-[calc(var(--hero-ems)*var(--hero-size))] max-w-full min-w-0'
          : 'flex min-h-[calc(var(--hero-size,3.5rem)*1.1)] w-full items-center',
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
      :show-code="props.showCode"
      :variant="props.variant"
      class="text-[length:min(var(--hero-size,3.5rem),calc(100cqi/var(--hero-ems)))] whitespace-nowrap"
      :class="props.inline ? '' : 'leading-[1.1] tracking-[-0.03em]'"
    />
  </span>
</template>
