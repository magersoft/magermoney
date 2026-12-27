<script setup lang="ts">
/**
 * The pattern worth the most in the whole reference (slide 13), and the direct
 * answer to «three taps before an expense can be written down»: the central
 * plus opens a sheet in which the amount is the first and largest thing, the
 * kind of operation is a segment under it, everything else is a row rather than
 * a bordered field, and the button that finishes it is at the bottom.
 *
 * Two things the reference never had to solve are here. A currency sits beside
 * the amount, because Moni is single-currency and this ledger is not — a number
 * without its currency is not an amount. Each screen owns its values, so
 * the sheet can write an expense, an income or a transfer without knowing
 * which one it is.
 *
 * It is built on reka's Dialog, which is what makes Escape, the click outside,
 * the focus trap and the return of focus to whatever opened it true rather than
 * claimed. Its arrival is `sheetUp` from `motion/presets`, so it settles rather
 * than springs and reduced motion drops the travel through `<MotionConfig>` in
 * the app; on close, reka takes the panel down at once, which is the behaviour
 * we want anyway — going away must never hold anyone up.
 */
import { XIcon } from '@lucide/vue';
import { Motion } from 'motion-v';
import {
  DialogContent,
  DialogDescription,
  DialogOverlay,
  DialogPortal,
  DialogRoot,
  DialogTitle,
} from 'reka-ui';
import { computed, nextTick, ref, useId, watch, type HTMLAttributes } from 'vue';
import { amountsHidden, revealFirst } from '../../lib/amount-privacy';
import { askUnfinished, focusFirstInvalid } from '../../lib/form-press';
import { cn } from '../../lib/utils';
import { Button } from '../ui/button';
import FieldNote from '../field-row/FieldNote.vue';
import MoneyInput from '../money-input/MoneyInput.vue';
import SegmentedControl from '../segmented-control/SegmentedControl.vue';
import type { SegmentedOption } from '../segmented-control/types';
import type { AmountLocale } from '../amount-lockup/format-amount';
import { fade, sheetUp } from '../../motion/presets';
import QuickAmountGrid from './QuickAmountGrid.vue';
import { useSwipeDismiss } from '../swipe-dismiss/use-swipe-dismiss';

const props = withDefaults(
  defineProps<{
    open: boolean;
    /** What is being written: «Новая операция». Also the sheet's name. */
    title: string;
    description?: string;
    /** The exact decimal string being typed. */
    amount: string;
    amountLabel: string;
    /** What is wrong with the amount and how to put it right, in the screen's words. */
    amountError?: string | undefined;
    /**
     * The currency of that amount — what the quick amounts are drawn in. How it
     * is chosen is the screen's business: the `currency` slot holds whatever
     * control belongs beside the number, from an app's currency picker to a
     * plain caption where there is nothing to choose.
     */
    code: string;
    scale?: number;
    locale?: AmountLocale;
    /** A balance below zero is real on a credit card; an amount spent never is. */
    allowNegative?: boolean;
    /** Расход / Доход / Перевод. Left out, the segment is not shown. */
    types?: readonly SegmentedOption[];
    type?: string;
    typeLabel?: string;
    /** Exact decimal strings worth one tap. */
    quickAmounts?: readonly string[];
    quickLabel?: string;
    confirmLabel: string;
    closeLabel: string;
    confirmDisabled?: boolean;
    /** Why it cannot be written now, when that is not up to the person: no connection. Holds the button. */
    heldBy?: string | undefined;
    class?: HTMLAttributes['class'];
  }>(),
  {
    description: undefined,
    amountError: undefined,
    scale: 2,
    locale: 'en',
    allowNegative: false,
    types: () => [],
    type: '',
    typeLabel: undefined,
    quickAmounts: () => [],
    quickLabel: undefined,
    confirmDisabled: false,
    heldBy: undefined,
    class: '',
  },
);

const emit = defineEmits<{
  'update:open': [open: boolean];
  'update:amount': [amount: string];
  'update:type': [type: string];
  confirm: [];
}>();

/*
 * The sheet's root is reka's renderless `DialogRoot`, so anything a screen puts
 * on this component — an id, a test hook — would be dropped there. It belongs
 * on the panel people actually see, which is where `$attrs` goes instead.
 */
defineOptions({ inheritAttrs: false });
const amountInvalid = ref(false);
const noteId = useId();
const heldId = useId();
/*
 * Hidden, the amount is not said to be wrong, and the button does not tell by being
 * held that it is empty or cannot be read: pressed, it asks to show the amounts.
 */
const amountError = computed(() => (amountsHidden() ? undefined : props.amountError));
const disabled = computed(
  () =>
    Boolean(props.heldBy) || (!amountsHidden() && (props.confirmDisabled || amountInvalid.value)),
);

/* The screen marks what is wrong; the cursor goes to the first of it. */
async function press(event: MouseEvent) {
  if (!revealFirst()) return;
  const panel = (event.currentTarget as Element).closest('[data-slot="quick-action-sheet"]');
  askUnfinished(panel);
  emit('confirm');
  await nextTick();
  focusFirstInvalid(panel);
}

/* The quick amounts go when amounts are hidden; a finger or a Tab left on one of them goes to the amount beside it. */
watch(amountsHidden, (hidden) => {
  const at = document.activeElement;
  if (!hidden || !at?.closest('[data-slot="quick-amount-grid"]')) return;
  const amount = at
    .closest('[data-slot="quick-action-sheet"]')
    ?.querySelector('[data-slot="quick-action-amount"]');
  void nextTick(() => amount?.querySelector<HTMLElement>('input, button')?.focus());
});

/* Dragged down, it closes — the same gesture every bottom sheet in the app answers to. */
const swipe = useSwipeDismiss(() => emit('update:open', false));
</script>

<template>
  <DialogRoot :open="props.open" @update:open="emit('update:open', $event)">
    <DialogPortal>
      <!--
        The primitive wraps the motion, the way reka's own animation guide does
        it, and never the other way round. Reka re-renders its layer on its own
        whenever another dialog opens or closes over this one (it moves
        `pointer-events` between them), and Vue then writes the layer's whole
        style back. With the motion outside, that style was still the one the
        motion rendered at the first frame — opacity 0, 24px down — so the sheet
        vanished under a «delete?» and stayed gone after «cancel». With the
        motion inside, whatever reka sets arrives as the motion's own attrs, and
        the motion renders it together with the values it has animated to.

        The motion is the primitive's only child, not even a comment beside it:
        dev builds keep comments, reka's slot then renders a fragment, and its
        own `v-show` no longer reaches the panel. Both parts exist only while
        the sheet is open, so closing takes them down at once and hands the
        focus back in the same tick, and every opening plays the arrival from
        its first frame.
      -->
      <DialogOverlay v-if="props.open" as-child>
        <Motion
          data-slot="quick-action-overlay"
          class="bg-ink/40 fixed inset-0 z-50"
          :initial="fade.initial"
          :animate="fade.animate"
          :transition="fade.transition"
        />
      </DialogOverlay>

      <!--
        Capped in `dvh` rather than `vh`: the viewport unit that shrinks when
        the on-screen keyboard comes up is the only one that keeps the sheet
        inside what is left of the screen.

        Reka points `aria-describedby` at its description itself and then lays
        these attrs over it, so the key must be absent, not `undefined`, when
        there is a description to name, or it wipes reka's id out. Without one,
        `undefined` is reka's own way to drop the attribute: no empty value and
        no id of a description that never renders.
      -->
      <DialogContent
        v-if="props.open"
        as-child
        v-bind="props.description ? $attrs : { 'aria-describedby': undefined, ...$attrs }"
        v-on="swipe"
      >
        <Motion
          data-slot="quick-action-sheet"
          :class="
            cn(
              'bg-surface-raised text-ink fixed inset-x-0 bottom-0 z-50 mx-auto w-full max-w-lg',
              'flex max-h-[92dvh] flex-col gap-4 overflow-y-auto rounded-t-2xl p-4',
              /* The footer stays over the fields: a field brought into view stops short of it. */
              'scroll-pt-4 scroll-pb-24',
              props.class,
            )
          "
          :initial="sheetUp.initial"
          :animate="sheetUp.animate"
          :transition="sheetUp.transition"
        >
          <div
            data-slot="sheet-grip"
            aria-hidden="true"
            class="bg-muted-foreground/30 mx-auto -mt-2 -mb-2 h-1 w-10 shrink-0 rounded-full"
          />
          <header class="flex items-start justify-between gap-3">
            <DialogTitle class="text-base font-medium">
              {{ props.title }}
            </DialogTitle>
            <button
              type="button"
              data-slot="quick-action-close"
              :aria-label="props.closeLabel"
              class="text-muted-foreground hover:bg-surface-sunken hover:text-ink focus-visible:outline-ring -mt-2 -mr-2 grid size-11 shrink-0 place-items-center rounded-full outline-offset-2 focus-visible:outline-2"
              @click="emit('update:open', false)"
            >
              <XIcon aria-hidden="true" class="size-5" />
            </button>
          </header>
          <DialogDescription v-if="props.description" class="text-muted-foreground -mt-2 text-sm">
            {{ props.description }}
          </DialogDescription>

          <!--
            The amount is the first thing and the largest, and the currency
            stands next to it: a number without its currency is not an amount,
            which is the one place this ledger cannot follow the reference.
          -->
          <div class="flex items-end gap-2">
            <label data-slot="quick-action-amount" class="flex min-w-0 flex-1 flex-col gap-1">
              <span class="text-muted-foreground text-xs font-medium">{{ props.amountLabel }}</span>
              <MoneyInput
                :model-value="props.amount"
                :currency="props.code"
                :scale="props.scale"
                :locale="props.locale"
                :allow-negative="props.allowNegative"
                class="h-14 rounded-none border-0 bg-transparent px-0 text-3xl focus-visible:ring-0"
                v-bind="
                  amountError ? { 'aria-invalid': 'true' as const, 'aria-describedby': noteId } : {}
                "
                @invalid-change="amountInvalid = $event"
                @update:model-value="emit('update:amount', $event)"
              />
            </label>
            <!--
              The control itself belongs to the screen, not here: which
              currencies are on offer, what they are called and in which
              language is an app's knowledge, and where a transfer has only the
              account's own currency there is nothing to open at all. The sheet
              owns only the place it stands in — beside the number, subordinate
              to it, never wider than it has to be.
            -->
            <div data-slot="quick-action-currency" class="flex shrink-0 items-end">
              <slot name="currency" />
            </div>
          </div>

          <FieldNote :id="noteId" :error="amountError" class="-mt-3" />

          <QuickAmountGrid
            :amounts="props.quickAmounts"
            :code="props.code"
            :scale="props.scale"
            :locale="props.locale"
            :aria-label="props.quickLabel"
            @pick="emit('update:amount', $event)"
          />

          <SegmentedControl
            v-if="props.types.length > 0"
            :model-value="props.type"
            :options="[...props.types]"
            :aria-label="props.typeLabel"
            @update:model-value="emit('update:type', $event)"
          />

          <div class="flex flex-col gap-2">
            <slot name="fields" />
          </div>

          <slot />

          <!--
            What else this sheet can raise, when the screen has more to offer
            than the one operation being written: quiet, and below the fields
            it is not part of.
          -->
          <div
            v-if="$slots.secondary"
            data-slot="quick-action-secondary"
            class="flex flex-col gap-2"
          >
            <slot name="secondary" />
          </div>

          <!--
            The button the sheet exists for cannot be the thing the keyboard
            covers, so it stays on the bottom edge instead of scrolling away
            with the fields, and it clears the home indicator.
          -->
          <div
            data-slot="quick-action-footer"
            class="bg-surface-raised sticky bottom-0 -mx-4 mt-auto px-4 pt-2 pb-[max(0.25rem,env(safe-area-inset-bottom))]"
          >
            <p :id="heldId" role="status" class="text-ink text-sm" :class="props.heldBy && 'pb-2'">
              {{ props.heldBy }}
            </p>
            <!-- The button the sheet exists for is a 48px target, never the 32px default. -->
            <Button
              data-slot="quick-action-confirm"
              size="lg"
              class="min-h-12 w-full"
              :disabled="disabled"
              :aria-describedby="props.heldBy ? heldId : undefined"
              @click="press"
            >
              {{ props.confirmLabel }}
            </Button>
          </div>
        </Motion>
      </DialogContent>
    </DialogPortal>
  </DialogRoot>
</template>
