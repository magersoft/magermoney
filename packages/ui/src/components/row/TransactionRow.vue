<script setup lang="ts">
/**
 * The most repeated object in the app (reference slides 12, 14): what was
 * bought, in which category, for how much, at what time. Every list of
 * movements is made of these — an account, the plan, transfers — so it is one
 * component rather than markup written out again on each screen.
 *
 * The amount is ink until the screen says what it is: money that came in is
 * green with a plus, money that leaves is red with a minus (`AmountVariant`).
 * The rows were all ink once, and the person could not tell one from the other
 * at a glance (TASK-177). The red is a quiet one, for twenty of them in a row.
 *
 * The row is the target: 56px tall, the whole of it one control when it leads
 * somewhere, and the chevron cannot take the tap.
 */
import { computed } from 'vue';
import { Primitive, type PrimitiveProps } from 'reka-ui';
import type { HTMLAttributes } from 'vue';
import { ChevronRightIcon } from '@lucide/vue';
import { cn } from '../../lib/utils';
import AmountLockup from '../amount-lockup/AmountLockup.vue';
import type { AmountLocale, AmountVariant } from '../amount-lockup/format-amount';

interface Props extends PrimitiveProps {
  /** What it was: «Пятёрочка». */
  title: string;
  /** Both parties of a transfer must be readable at every width. */
  wrapTitle?: boolean;
  /** Which category it fell into. Optional — a transfer has none. */
  category?: string;
  /** A caption that needs the space below both the title and the amount. */
  fullWidthCategory?: boolean;
  /** The exact decimal string, as stored. Nothing for a row that moved no money. */
  amount?: string;
  code: string;
  scale?: number;
  locale?: AmountLocale;
  /** Repeats the code after the number, when a glyph is shared on the screen. */
  showCode?: boolean;
  /** What the amount is: it decides the sign and the colour. */
  variant?: AmountVariant;
  /** When it happened, formatted by the screen: «14:32». */
  time?: string;
  /** Where the row leads. Without it the row is not a control. */
  href?: string;
  class?: HTMLAttributes['class'];
}

const props = withDefaults(defineProps<Props>(), {
  as: 'div',
  category: undefined,
  amount: undefined,
  wrapTitle: false,
  scale: 2,
  locale: 'en',
  showCode: false,
  variant: 'balance',
  time: undefined,
  href: undefined,
  class: '',
});

/* One destination, spelled the way the element it renders as expects it. */
const linkAttrs = computed(() => {
  if (!props.href) return {};
  return props.as === 'a' ? { href: props.href } : { to: props.href };
});
</script>

<template>
  <Primitive
    data-slot="transaction-row"
    :as="as"
    :as-child="asChild"
    v-bind="linkAttrs"
    :class="
      cn(
        'text-ink flex min-h-14 w-full items-center text-start gap-x-[12px] rounded-lg px-[8px] py-2',
        'duration-fast ease-out-quart transition-colors outline-offset-[-2px]',
        props.href && 'hover:bg-surface-sunken/60',
        'focus-visible:outline-ring focus-visible:outline-2 motion-reduce:transition-none',
        props.class,
      )
    "
  >
    <span
      v-if="$slots.icon"
      data-slot="transaction-row-icon"
      aria-hidden="true"
      class="bg-surface-sunken text-ink grid size-10 shrink-0 place-items-center rounded-full"
    >
      <slot name="icon" />
    </span>

    <slot name="leading" />
    <span v-if="$slots.date" class="sr-only"><slot name="date" /></span>

    <!-- The title gives when the row is too narrow, and in enlarged text the amount goes under it. On a phone, or
         in large text on any window, the name and what is said under it take more lines instead of losing their end. -->
    <span class="@container flex min-w-0 flex-1 flex-wrap items-center gap-x-[12px]">
      <span class="flex min-w-0 flex-[1_1_4rem] flex-col">
        <span
          data-slot="transaction-row-title"
          class="text-sm font-medium hyphens-auto"
          :class="
            props.wrapTitle
              ? 'wrap-anywhere whitespace-normal'
              : 'truncate @max-[20rem]:wrap-anywhere @max-[20rem]:whitespace-normal'
          "
          >{{ props.title }}<slot name="badge"
        /></span>
        <span
          v-if="props.category && !props.fullWidthCategory"
          data-slot="transaction-row-category"
          class="text-muted-foreground truncate text-xs hyphens-auto @max-[20rem]:wrap-anywhere @max-[20rem]:whitespace-normal"
          >{{ props.category }}</span
        >
      </span>

      <span
        data-slot="transaction-row-amount"
        class="ms-auto flex max-w-full shrink-0 flex-col items-end gap-0.5"
      >
        <slot name="amount">
          <AmountLockup
            v-if="props.amount !== undefined"
            wrap
            :amount="props.amount"
            :code="props.code"
            :scale="props.scale"
            :locale="props.locale"
            :show-code="props.showCode"
            :variant="props.variant"
            class="text-sm"
          />
        </slot>
        <slot name="secondary" />
        <span
          v-if="props.time"
          data-slot="transaction-row-time"
          class="text-muted-foreground text-end text-xs tabular-nums"
          >{{ props.time }}</span
        >
      </span>
      <span
        v-if="props.category && props.fullWidthCategory"
        data-slot="transaction-row-category"
        class="text-muted-foreground basis-full text-xs hyphens-none"
        >{{ props.category }}</span
      >
    </span>

    <ChevronRightIcon
      v-if="props.href"
      data-slot="row-chevron"
      aria-hidden="true"
      class="text-muted-foreground pointer-events-none size-[20px] shrink-0"
    />
  </Primitive>
</template>
