<script setup lang="ts">
/**
 * The amount lockup — the one thing the app is recognised by, and therefore the
 * only place an amount is ever set. The symbol leads, the fraction is set at
 * 0.6 of the integer and sits on the same baseline.
 *
 * The size comes from outside: nothing here declares a font size, so the same
 * component is the hero on the home screen and the number inside a chip, and
 * the 0.6 proportion holds at every step because it is expressed in `em`. It
 * stops at 11 px, the smallest size of the scale: kopecks nobody can read are
 * not a quieter figure, they are a missing one.
 *
 * `data-amount` is what makes the digits tabular (`styles/index.css`), so an
 * amount of the same length does not shift as it updates.
 *
 * What lies is ink. What comes, leaves or changes is coloured, always with its
 * sign, and `variant` says which it is (`AmountVariant`). Hidden, every one of
 * them is the same ink mask: a colour would tell the sign.
 */
import { computed } from 'vue';
import { amountsHidden } from '../../lib/amount-privacy';
import { cn } from '../../lib/utils';
import {
  formatAmountLockup,
  signOf,
  spokenAmount,
  type AmountLocale,
  type AmountVariant,
} from './format-amount';

const props = withDefaults(
  defineProps<{
    /** The exact decimal string, as stored. */
    amount: string;
    code: string;
    locale?: AmountLocale;
    /** `null` forces the code into the symbol's place; omit it to resolve. */
    symbol?: string | null;
    scale?: number;
    /** Repeats the code after the number, when a glyph is shared on screen. */
    showCode?: boolean;
    /** A narrow row may break only at a thousands separator. */
    wrap?: boolean;
    variant?: AmountVariant;
    class?: string;
  }>(),
  {
    locale: 'en',
    symbol: undefined,
    scale: 2,
    showCode: false,
    wrap: false,
    variant: 'balance',
    class: '',
  },
);

const parts = computed(() =>
  formatAmountLockup(props.amount, {
    code: props.code,
    locale: props.locale,
    symbol: props.symbol,
    scale: props.scale,
    showCode: props.showCode,
    ...signOf(props.variant),
  }),
);

const tone = computed(() => {
  const { sign } = parts.value;
  switch (props.variant) {
    case 'change':
      return sign && (sign === '+' ? 'text-positive' : 'text-negative');
    /* Set in a grey sentence, a hidden one is ink there too. */
    case 'in':
    case 'out':
      return !sign ? 'text-ink' : sign === '+' ? 'text-inflow' : 'text-outflow';
    default:
      return '';
  }
});

/* Mono caps with the tracking the small labels use, at the fraction's size. */
const small = computed(() =>
  props.wrap ? 'text-[max(0.6em,11px)]' : 'text-[max(0.6em,0.6875rem)]',
);
const mono = computed(() => 'font-mono uppercase tracking-[0.08em] ' + small.value);
// Keep each separator in the text, including the non-breaking spaces in Russian.
// Only the explicit break before the next group is optional.
const groups = computed(() =>
  props.wrap ? parts.value.integer.split(/(?<=[,\s])/) : [parts.value.integer],
);
</script>

<template>
  <span
    data-amount
    data-slot="amount-lockup"
    :class="
      cn(
        'inline-flex items-baseline font-semibold',
        tone,
        props.wrap && 'max-w-full text-end',
        props.class,
      )
    "
  >
    <span class="sr-only">{{ spokenAmount(parts, props.code) }}</span>
    <span
      aria-hidden="true"
      :class="props.wrap ? 'min-w-0 whitespace-normal' : 'inline-flex items-baseline gap-[0.15em]'"
    >
      <!-- The sign hugs the symbol; the gap belongs between symbol and digits. -->
      <span :class="props.wrap ? 'me-[0.15em]' : 'inline-flex items-baseline'">
        <span v-if="parts.sign" data-slot="amount-sign">{{ parts.sign }}</span>
        <span data-slot="amount-lead" :class="parts.lead.kind === 'code' ? mono : undefined">{{
          parts.lead.text
        }}</span>
      </span>
      <span :class="!props.wrap && 'inline-flex items-baseline'">
        <!-- The mask has no fraction, and its line is as tall as one that has: an empty character
             that our own face has, or another font's height would come with it. -->
        <span v-if="amountsHidden() && props.scale > 0" :class="small" v-text="'\uFEFF'" />
        <span data-slot="amount-integer">
          <template v-for="(group, index) in groups" :key="index">
            <wbr v-if="index" />{{ group }}
          </template>
        </span>
        <span v-if="parts.fraction" data-slot="amount-fraction" :class="small">{{
          parts.fraction
        }}</span>
      </span>
      <span
        v-if="parts.code"
        data-slot="amount-code"
        :class="[mono, props.wrap && 'ms-[0.15em]']"
        >{{ parts.code }}</span
      >
    </span>
  </span>
</template>
