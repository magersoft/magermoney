<script setup lang="ts">
import { computed } from 'vue';
import { StarIcon } from '@lucide/vue';
import { Primitive, type PrimitiveProps } from 'reka-ui';
import type { HTMLAttributes } from 'vue';
import { cn } from '../../lib/utils';
import AmountLockup from '../amount-lockup/AmountLockup.vue';
import CurrencyIcon from '../currency-icon/CurrencyIcon.vue';
import { amountEms, formatAmountLockup, type AmountLocale } from '../amount-lockup/format-amount';
import { cardFillStyle } from './palette';
import type { AccountCardItem } from './types';

interface Props extends PrimitiveProps {
  account: AccountCardItem;
  /** The base currency. An account held in anything else gets marked. */
  baseCode?: string;
  locale?: AmountLocale;
  class?: HTMLAttributes['class'];
}

const props = withDefaults(defineProps<Props>(), {
  as: 'a',
  baseCode: undefined,
  locale: 'en',
  class: '',
});

/*
 * The multicurrency fact the reference has no answer for: money that is not in
 * the currency you count in. The code in mono caps is the mark, and it is real
 * text, so a screen reader reaches it along with the balance.
 */
const foreign = computed(
  () =>
    props.baseCode !== undefined &&
    props.account.code.toUpperCase() !== props.baseCode.toUpperCase(),
);

/** How wide the figure sets, in em: what its size is fitted to the card by. */
const ems = computed(() =>
  amountEms(
    formatAmountLockup(props.account.amount, {
      code: props.account.code,
      scale: props.account.scale ?? 2,
      locale: props.locale,
    }),
  ),
);

const masked = computed(() => (props.account.last4 ? `•• ${props.account.last4}` : null));
const footing = computed(() =>
  props.account.isCard ? masked.value : (props.account.reference ?? null),
);

/*
 * One destination, spelled the way the element it renders as expects it: an
 * anchor takes `href`, a router link takes `to`. A screen therefore swaps `as`
 * and nothing else, and cannot end up with a card that leads nowhere.
 */
const linkAttrs = computed(() => {
  if (!props.account.href) return {};
  return props.as === 'a' ? { href: props.account.href } : { to: props.account.href };
});
</script>

<template>
  <Primitive
    data-slot="account-card"
    :as="as"
    :as-child="asChild"
    :data-foreign="foreign || undefined"
    :data-colorway="props.account.colorway ?? undefined"
    :style="cardFillStyle(props.account.bankFill, props.account.colorway)"
    v-bind="linkAttrs"
    :class="
      cn(
        'bg-card-fill text-card-ink shadow-card relative flex flex-col rounded-xl p-4',
        /*
         * The edge the dark theme needs and the light one does not: with no
         * shadow on a dark canvas, a hairline of ink is what catches the top of
         * a card against whatever it is lying on. In light the token is
         * transparent and this draws nothing.
         */
        'border-card-edge border',
        /*
         * The sheen is painted on the element itself rather than in a layer of
         * its own: `background-image` sits above `background-color` and below
         * every child, which is exactly where light on a surface belongs, and
         * it saves an overlay that would have to be excluded from the a11y tree
         * and from pointer events.
         */
        'card-gloss overflow-hidden bg-clip-padding',
        'duration-fast ease-out-quart outline-offset-2 transition-transform',
        'hover:-translate-y-0.5 focus-visible:-translate-y-0.5',
        'focus-visible:outline-ring focus-visible:outline-2 motion-reduce:transition-none',
        'aspect-[1.73/1] gap-2 sm:max-w-[22rem]',
        props.class,
      )
    "
  >
    <span class="flex items-start justify-between gap-2">
      <span class="min-w-0 flex-1 break-words text-sm font-medium">{{ props.account.name }}</span>
      <!--
        The star sits with the furniture rather than the name, so a long name
        still gets the whole row to truncate in, and it is centred against the
        mark rather than the text so the two read as one group. Filled and in
        full ink, the same star the account's own screen is toggled with: a
        quieter tone would not clear the 3:1 a graphic owes (WCAG 1.4.11), and
        at 14px the size is the quiet.
      -->
      <span class="flex shrink-0 items-center gap-1.5">
        <StarIcon
          v-if="props.account.pinned"
          data-slot="account-card-pinned"
          role="img"
          class="fill-current"
          :aria-label="props.account.pinnedLabel"
          :size="16"
        />
        <span aria-hidden="true">
          <CurrencyIcon
            :code="props.account.code"
            :kind="props.account.kind"
            :country="props.account.country"
            :size="24"
          />
        </span>
      </span>
    </span>

    <!--
      A whole wallet fraction in enlarged text is wider than the card. The badge
      goes under it first, and past that the figure is set as large as the card
      lets it: a smaller amount can be read, half of one cannot.
    -->
    <span class="flex flex-wrap items-baseline justify-between gap-x-2">
      <span
        class="@container min-w-0 flex-[1_1_calc(var(--ems)*var(--size))]"
        :style="{ '--ems': ems.toFixed(2), '--size': '1.125rem' }"
      >
        <AmountLockup
          wrap
          :amount="props.account.amount"
          :code="props.account.code"
          :scale="props.account.scale ?? 2"
          :locale="props.locale"
          class="text-[length:clamp(11px,calc(100cqi/var(--ems)),var(--size))]"
        />
      </span>
      <span
        v-if="foreign"
        data-slot="account-card-foreign"
        class="bg-ink/10 text-2xs shrink-0 rounded-full px-2 py-0.5 font-mono tracking-[0.08em] uppercase"
        >{{ props.account.code.toUpperCase() }}</span
      >
    </span>

    <!--
      The foot. `mt-auto` pushes it to the bottom edge whatever the card's
      height, which is what makes the chip and the digits sit where they sit on
      a real card rather than floating under the balance.
    -->
    <span class="mt-auto flex items-end justify-between gap-2 pt-2">
      <!--
        The chip: the one piece of a bank card that is a shape rather than a
        word, and the fastest signal that this rectangle is meant to be a card.
        Drawn in ink at a low opacity, so it belongs to the surface rather than
        sitting on it, and hidden from the a11y tree — it says nothing.
      -->
      <svg
        data-slot="account-card-chip"
        :width="28"
        :height="22"
        viewBox="0 0 28 22"
        aria-hidden="true"
        focusable="false"
        class="shrink-0"
      >
        <!--
          A filled pad with its contacts cut out of it, rather than an outline:
          an outlined grid reads as a table icon, and the thing that makes a
          chip a chip is that it is a solid gold pad with seams.
        -->
        <rect x="0" y="0" width="28" height="22" rx="3.5" fill="currentColor" fill-opacity="0.38" />
        <path
          d="M0 7.5h28M0 14.5h28M10 0v22M18.5 0v22"
          stroke="currentColor"
          stroke-opacity="0.5"
          stroke-width="1.25"
        />
        <rect x="10" y="7.5" width="8.5" height="7" fill="currentColor" fill-opacity="0.22" />
      </svg>

      <span
        v-if="footing"
        data-slot="account-card-footing"
        class="text-2xs min-w-0 break-words font-mono tracking-[0.12em] tabular-nums"
        >{{ footing }}</span
      >
    </span>
  </Primitive>
</template>
