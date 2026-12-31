<script setup lang="ts">
/**
 * The pattern worth the most in the whole reference (slide 13): the central
 * plus opens a sheet in which the kind of operation is a switch, the amount is
 * the largest thing, everything else is a row, and the button that finishes it
 * stands at the bottom. The picker opens on its title. By touch the cursor
 * goes where the person taps, and the keyboard with it (`lib/cursor.ts`).
 *
 * Two things the reference never had to solve are here. A currency sits beside
 * the amount, because Moni is single-currency and this ledger is not — a number
 * without its currency is not an amount. Each screen owns its values, so
 * the sheet can write an expense, an income or a transfer without knowing
 * which one it is.
 *
 * The button goes out only while a write is on its way or for a reason that is
 * not the person's to mend (`heldBy`). What is missing or badly written is told
 * by the press, at every such field, the same in every sheet (Q-6).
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
import {
  computed,
  nextTick,
  ref,
  shallowRef,
  useId,
  useTemplateRef,
  watch,
  type HTMLAttributes,
} from 'vue';
import { amountsHidden, revealFirst } from '../../lib/amount-privacy';
import { byTouch, focusField, focusName, mayPutCursor, typing } from '../../lib/cursor';
import { askUnfinished, focusFirstInvalid } from '../../lib/form-press';
import { takePassingToasts } from '../../lib/passing-toasts';
import { cn } from '../../lib/utils';
import { useWayBack } from '../../lib/way-back';
import { Button } from '../ui/button';
import FormField from '../field-row/FormField.vue';
import { FIELD_CONTROL } from '../field-row/shell';
import MoneyInput from '../money-input/MoneyInput.vue';
import KindPicker from '../kind-picker/KindPicker.vue';
import type { KindOption } from '../kind-picker/types';
import { formatAmountLockup, type AmountLocale } from '../amount-lockup/format-amount';
import { fade, sheetUp } from '../../motion/presets';
import QuickAmountGrid from './QuickAmountGrid.vue';
import { useSwipeDismiss } from '../swipe-dismiss/use-swipe-dismiss';
import { useWritten } from '../swipe-dismiss/use-written';
import { useSheetSwitch } from './sheet-switch';
import { useSheetRoom } from './use-sheet-room';

const props = withDefaults(
  defineProps<{
    open: boolean;
    /** What is being written: «Новая операция». Also the sheet's name. */
    title: string;
    description?: string;
    /** Ask for an account on its own before showing the fields that depend on it. */
    awaitingAccount?: boolean;
    /** The amounts belong to the rows instead of one main field. */
    rowAmounts?: boolean;
    /** Put the submit action in the sheet navigation bar. Opening leaves the keyboard down. */
    barAction?: boolean;
    /** A lost reply can only be retried with exactly the original values. */
    frozen?: boolean;
    /** The exact decimal string being typed. */
    amount: string;
    amountLabel: string;
    /** What is wrong with the amount and how to put it right, in the screen's words. */
    amountError?: string | undefined;
    /** What to say when the text is not an amount in this currency. Said at once, as `MoneyRow` does. */
    amountInvalidText?: string | undefined;
    /** A quiet line under the amount: what it is measured by. */
    amountHint?: string | undefined;
    /**
     * The currency of that amount, or nothing while there is none yet. Its sign
     * stands before the number and its code after it, by the rule of every
     * amount. Where the currency can be chosen, the `currency` slot holds the
     * control, and the code is the control's to show.
     */
    code: string;
    /** What the amount is counted in until the currency is known, said with its label: «в валюте счёта». */
    codeHint?: string | undefined;
    /** The sign of this currency is another's on the screen too: the code follows. */
    showCode?: boolean;
    scale?: number;
    locale?: AmountLocale;
    /** A balance below zero is real on a credit card; an amount spent never is. */
    allowNegative?: boolean;
    /** Расход / Доход / Перевод. Left out, the segment is not shown. */
    types?: readonly KindOption[];
    type?: string;
    typeLabel?: string;
    /** Exact decimal strings worth one tap. */
    quickAmounts?: readonly string[];
    quickLabel?: string;
    confirmLabel: string;
    closeLabel: string;
    /** It is being written: the button waits and says so, with `busyLabel`. */
    busy?: boolean;
    /** «Recording…»: what the button says meanwhile. */
    busyLabel?: string | undefined;
    /** Something else is on its way that has to end first, and says so where it was asked for. */
    waits?: boolean;
    /** Why it cannot be written now, when that is not up to the person: no connection. Holds the button. */
    heldBy?: string | undefined;
    /** Enter in a field is the same press as the button, as in a form. */
    enterSaves?: boolean;
    class?: HTMLAttributes['class'];
  }>(),
  {
    description: undefined,
    amountError: undefined,
    amountInvalidText: undefined,
    amountHint: undefined,
    codeHint: undefined,
    showCode: false,
    scale: 2,
    locale: 'en',
    allowNegative: false,
    types: () => [],
    type: '',
    typeLabel: undefined,
    quickAmounts: () => [],
    quickLabel: undefined,
    busy: false,
    busyLabel: undefined,
    waits: false,
    heldBy: undefined,
    enterSaves: false,
    class: '',
  },
);

const emit = defineEmits<{
  'update:open': [open: boolean];
  'update:amount': [amount: string];
  'update:type': [type: string];
  /** The text stopped or started being an amount: the last good one is still in `amount`, so the save has to wait. */
  'amount-invalid-change': [invalid: boolean];
  confirm: [];
  /** Open, and the cursor is in its place: a screen that needs it in another field moves it now. */
  shown: [];
}>();

/*
 * The sheet's root is reka's renderless `DialogRoot`, so anything a screen puts
 * on this component — an id, a test hook — would be dropped there. It belongs
 * on the panel people actually see, which is where `$attrs` goes instead.
 */
defineOptions({ inheritAttrs: false });
const heldId = useId();
const amountInvalid = ref(false);
function judge(invalid: boolean) {
  amountInvalid.value = invalid;
  emit('amount-invalid-change', invalid);
}
/* Hidden, the amount is not said to be wrong: that it is empty or cannot be read is told by an error too. */
const amountError = computed(() => {
  if (amountsHidden()) return undefined;
  return amountInvalid.value ? (props.amountInvalidText ?? props.amountError) : props.amountError;
});
/* Only the sign and the code are taken: the digits are the field's. */
const marks = computed(() =>
  props.code === ''
    ? undefined
    : formatAmountLockup('0', {
        code: props.code,
        locale: props.locale,
        showCode: props.showCode,
      }),
);

/*
 * As large as the sheet's amount is, or as much smaller as it takes for all that
 * is typed to fit (`--typed`, from the field): 0.62 em is the widest digit with
 * room for the cursor. 16px at the least, or a phone zooms the page to the field.
 */
const FITTED = 'text-[length:max(16px,min(1.5rem,calc(100cqw/(max(var(--typed,1),1)*0.62))))]';

/* The screen marks what is wrong; the cursor goes to the first of it. */
async function press(event: Event) {
  /* Shown from here with nothing typed, the next thing to do is to type. */
  if (!revealFirst(props.amount === '' ? focusAmount : undefined)) return;
  const panel = (event.currentTarget as Element).closest('[data-slot="quick-action-sheet"]');
  askUnfinished(panel);
  emit('confirm');
  await nextTick();
  focusFirstInvalid(panel);
}

function entered(event: KeyboardEvent) {
  if (
    !props.enterSaves ||
    props.busy ||
    props.waits ||
    props.heldBy ||
    event.repeat ||
    event.isComposing
  )
    return;
  /* A button, a list or a search in it has its own use for the key. */
  if (!(event.target as Element).matches('input:not([role="combobox"])')) return;
  event.preventDefault();
  void press(event);
}

/** The panel is reka's to render, inside a portal: it is found by an element of ours. */
const footer = shallowRef<HTMLElement | null>(null);
const panel = () => footer.value?.closest<HTMLElement>('[data-slot="quick-action-sheet"]') ?? null;
const amountField = () =>
  panel()?.querySelector<HTMLElement>(
    '[data-slot="quick-action-amount"] :is(input, [data-slot="hidden-field"])',
  );
function focusAmount() {
  focusField(amountField());
}
/** For what happens by itself or by a press elsewhere: the cursor goes on to the amount, or stays put. */
function resumeAmount() {
  if (mayPutCursor()) focusAmount();
}

const { under, room, whole, keyboard, tight } = useSheetRoom(
  () => props.open,
  panel,
  props.rowAmounts,
);

/*
 * Changing the kind of operation puts another sheet in this one's place. What
 * is read here belongs to one opening: whether this sheet came by such a change
 * and how the person made it.
 */
const switching = useSheetSwitch();
const cameBy = shallowRef<'keys' | 'touch' | 'typing'>();
/** Not closing but giving way to the next kind: that sheet takes the focus itself. */
const gaveWay = ref(false);
/** The kinds say what is written, so in a tight place they stand in for the name. */
const inLine = computed(() => tight.value && props.types.length > 0 && !props.barAction);
watch(
  () => props.open,
  (open) => {
    if (!open) return;
    takePassingToasts();
    gaveWay.value = false;
    cameBy.value = switching.by;
    switching.by = undefined;
  },
  { immediate: true },
);
const byKeys = ref(false);
function changeType(type: string) {
  if (type === props.type) return;
  gaveWay.value = true;
  switching.by = byKeys.value ? 'keys' : typing() ? 'typing' : 'touch';
  emit('update:type', type);
}

/*
 * Where the focus goes as the sheet comes. Somebody moving along the kinds with
 * the arrows stays on the kinds. The first opening of the picker names the sheet. By
 * touch it is on the sheet's name, and the keyboard comes when a field is
 * tapped; only one that was up when the kind was changed stays up.
 */
const { remember, goBack } = useWayBack(() => switching.opener);
function takeFocus(event: Event) {
  remember();
  event.preventDefault();
  if (props.rowAmounts || (props.barAction && cameBy.value !== 'keys'))
    focusName(panel()?.querySelector<HTMLElement>('[data-slot="quick-action-title"]'));
  else if (cameBy.value === 'keys')
    panel()?.querySelector<HTMLElement>('[role="radio"][aria-checked="true"]')?.focus();
  else if (!props.awaitingAccount && cameBy.value === 'typing') amountField()?.focus();
  else if (!props.awaitingAccount && (!props.types.length || cameBy.value) && mayPutCursor())
    focusAmount();
  else focusName(panel()?.querySelector<HTMLElement>('[data-slot="quick-action-title"]'));
  emit('shown');
}
function giveFocusBack(event: Event) {
  if (gaveWay.value) return event.preventDefault();
  goBack(event);
}

/* The quick amounts go when amounts are hidden; a finger or a Tab left on one of them goes to the amount beside it. */
watch(amountsHidden, (hidden) => {
  const at = document.activeElement;
  if (!hidden || !at?.closest('[data-slot="quick-amount-grid"]')) return;
  void nextTick(focusAmount);
});

/* Dragged down, it closes — the same gesture every bottom sheet in the app answers to. */
const written = useWritten();
const swipe = useSwipeDismiss(() => emit('update:open', false), { written: written.any });

const amountInput = useTemplateRef<InstanceType<typeof MoneyInput>>('amountInput');
/**
 * The sheet stays open for another record. The amount is the same element, so
 * the cursor and the phone's keys stay where they are; what was typed for the
 * last one is gone, text that was no amount included. The screen empties its
 * own values. Where there is little room the whole panel scrolls and not its
 * body, and what the next record is about is said at the top of either.
 */
function startOver() {
  amountInput.value?.forget();
  written.forget();
  panel()?.scrollTo(0, 0);
  panel()?.querySelector('[data-slot="quick-action-body"]')?.scrollTo(0, 0);
  resumeAmount();
}

/** Keep the kinds in sight unless they would push the amount below the fold at large text sizes. */
function showAccount() {
  const sheet = panel();
  const room = whole.value ? sheet : sheet?.querySelector('[data-slot="quick-action-body"]');
  const account = sheet?.querySelector('[data-slot="quick-action-accounts"]');
  const amount = sheet?.querySelector('[data-slot="quick-action-amount"]');
  if (!room || !account || !amount) return;
  const view = room.getBoundingClientRect();
  const top = account.getBoundingClientRect().top;
  const bottom = amount.getBoundingClientRect().bottom;
  /* Share the spare room on a short screen. Even the usual scroll padding can hide the last digit. */
  const inset = Math.max(0, Math.min(16, (view.height - (bottom - top)) / 2));
  room.scrollTo(
    0,
    bottom + room.scrollTop > view.bottom ? room.scrollTop + top - view.top - inset : 0,
  );
}
defineExpose({ resumeAmount, startOver, showAccount });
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
          :initial="cameBy ? false : fade.initial"
          :animate="fade.animate"
          :transition="fade.transition"
        />
      </DialogOverlay>

      <!--
        Two parts: what is written scrolls, and the button stands under it, so no
        field ever shows through or below the button. The keyboard is answered by
        `useSheetRoom`: no viewport unit knows about it on a phone.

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
        v-on="{ ...swipe, ...written.on }"
        @interact-outside="written.hold"
        @open-auto-focus="takeFocus"
        @close-auto-focus="giveFocusBack"
      >
        <Motion
          data-slot="quick-action-sheet"
          :data-whole="whole ? '' : undefined"
          :data-keyboard="keyboard ? '' : undefined"
          :data-tight="inLine ? '' : undefined"
          :data-kinds="props.types.length > 0 ? '' : undefined"
          :style="{
            '--sheet-under': `${under}px`,
            '--sheet-room': room === undefined ? '92dvh' : `${room}px`,
          }"
          :class="
            cn(
              'group/sheet bg-surface-raised text-ink fixed inset-x-0 bottom-(--sheet-under) z-50 mx-auto w-full max-w-lg',
              /* `clip` and not `hidden`: a field brought into view may scroll the body, never the panel round it. */
              'flex max-h-(--sheet-room) flex-col overflow-clip rounded-t-2xl',
              /* With kinds in it, one height for all of them: a change moves neither the sheet nor its button. */
              'data-kinds:h-[min(var(--sheet-room),48rem)]',
              !props.barAction && 'data-whole:block',
              'data-whole:scroll-py-4 data-whole:overflow-y-auto data-whole:overscroll-contain',
              props.class,
            )
          "
          :initial="cameBy ? false : sheetUp.initial"
          :animate="sheetUp.animate"
          :transition="sheetUp.transition"
        >
          <div
            data-slot="quick-action-body"
            :inert="props.frozen || (props.busy && props.barAction)"
            class="flex min-h-0 flex-1 scroll-py-4 flex-col gap-4 overflow-y-auto overscroll-contain p-4 group-data-tight/sheet:gap-2 group-data-tight/sheet:pt-2 group-data-whole/sheet:flex-none group-data-whole/sheet:overflow-visible *:shrink-0"
            @keydown.enter="entered"
          >
            <div
              v-if="!props.barAction"
              data-slot="sheet-grip"
              aria-hidden="true"
              class="bg-muted-foreground/30 mx-auto -mt-2 -mb-2 h-1 w-10 shrink-0 rounded-full group-data-tight/sheet:hidden"
            />
            <!--
              The kind first: it says what the amount below is. It is part of
              writing the operation down, not a menu in front of it. What a kind
              has to say about itself goes under them: above, it would push them
              from under the finger that is going through them. On a small phone
              with the keys up the way out stands at the end of their row: the
              fields need the room. A press on a kind leaves the cursor where it
              is, or the keys would go down under the finger and the kind with
              them.
            -->
            <div
              data-slot="quick-action-top"
              class="flex flex-col gap-4 group-data-tight/sheet:flex-row group-data-tight/sheet:flex-wrap group-data-tight/sheet:items-center group-data-tight/sheet:gap-1"
            >
              <header
                v-if="!props.barAction"
                class="-mb-3 flex items-start justify-between gap-3 group-data-tight/sheet:order-1 group-data-tight/sheet:mb-0 group-data-tight/sheet:pt-2"
              >
                <DialogTitle
                  data-slot="quick-action-title"
                  :class="props.types.length && props.typeLabel && 'sr-only'"
                  class="min-w-0 outline-none text-base font-medium break-words hyphens-auto group-data-tight/sheet:sr-only"
                >
                  {{ props.title }}
                </DialogTitle>
                <!-- The picker already shows the kind. Keep the specific name on the dialog. -->
                <span
                  v-if="props.types.length && props.typeLabel"
                  aria-hidden="true"
                  class="min-w-0 text-base font-medium break-words hyphens-auto group-data-tight/sheet:hidden"
                  >{{ props.typeLabel }}</span
                >
                <button
                  type="button"
                  data-slot="quick-action-close"
                  :class="props.types.length && 'max-w-[52px]'"
                  :aria-label="props.closeLabel"
                  class="text-muted-foreground hover:bg-surface-sunken hover:text-ink focus-visible:outline-ring -mt-2 -mr-2 grid size-11 shrink-0 place-items-center rounded-full outline-offset-2 focus-visible:outline-2"
                  @click="emit('update:open', false)"
                >
                  <XIcon aria-hidden="true" class="size-5" />
                </button>
              </header>
              <KindPicker
                v-if="props.types.length > 0"
                class="group-data-tight/sheet:min-w-0 group-data-tight/sheet:flex-1"
                :model-value="props.type"
                :options="props.types"
                :aria-label="props.typeLabel"
                @mousedown.prevent
                @keydown.capture="byKeys = true"
                @pointerdown.capture="byKeys = false"
                @update:model-value="changeType"
              />

              <DialogDescription
                v-if="props.description"
                class="text-muted-foreground text-sm group-data-tight/sheet:order-2 group-data-tight/sheet:basis-full"
              >
                <!-- The same words, where one of them has to stand out. -->
                <slot name="description">
                  {{ props.description }}
                </slot>
              </DialogDescription>
            </div>

            <!-- In the "+" the choice of accounts determines the currency of the amount. -->
            <div
              v-if="props.types.length && $slots.accounts"
              data-slot="quick-action-accounts"
              class="flex flex-col gap-2"
            >
              <slot name="accounts" />
            </div>

            <!--
              The largest thing in the sheet, and visible while it is empty: the
              same edge as every field, with the currency's sign before the number
              and its code after it where the sign is not enough.
            -->
            <FormField
              v-if="!props.awaitingAccount && !props.rowAmounts"
              data-slot="quick-action-amount"
              :label="props.amountLabel"
              required
              :hint="props.amountHint"
              :error="amountError"
            >
              <template #label>
                <!-- The unit until there is a currency: a part of the question, not a second thing in an empty field. -->
                <span
                  v-if="props.code || props.codeHint"
                  :class="props.code && 'sr-only'"
                  :data-slot="props.code ? undefined : 'amount-code-hint'"
                  >, {{ props.code || props.codeHint }}</span
                >
              </template>
              <template #default="{ control }">
                <!--
                  The two places beside the field are there from the start: a
                  sign arriving among bare siblings makes Vue move the input,
                  and a moved input loses the cursor and the phone's keys.

                  What stands after the amount goes under it where the two do not
                  fit side by side, and a long amount is set smaller: the number
                  is checked against what was meant, so all of it is in sight.
                -->
                <span class="flex flex-wrap items-center gap-x-2">
                  <span class="flex min-w-0 grow basis-24 items-center gap-2">
                    <span class="contents">
                      <span
                        v-if="marks"
                        data-slot="amount-lead"
                        aria-hidden="true"
                        :class="
                          marks.lead.kind === 'symbol'
                            ? 'text-2xl leading-none font-semibold'
                            : 'text-muted-foreground font-mono text-sm font-medium tracking-[0.06em]'
                        "
                        >{{ marks.lead.text }}</span
                      >
                    </span>
                    <span class="@container min-w-0 flex-1">
                      <MoneyInput
                        ref="amountInput"
                        v-bind="control"
                        :model-value="props.amount"
                        :currency="props.code"
                        :scale="props.scale"
                        :locale="props.locale"
                        :allow-negative="props.allowNegative"
                        :class="
                          cn(
                            FIELD_CONTROL,
                            'h-11 rounded-none leading-none font-semibold focus-visible:ring-0',
                            FITTED,
                          )
                        "
                        @invalid-change="judge"
                        @update:model-value="emit('update:amount', $event)"
                      />
                    </span>
                  </span>
                  <span class="contents">
                    <!--
                    Which currencies are on offer, what they are called and in
                    which language is an app's knowledge, so the control is the
                    screen's. The sheet owns only the place it stands in.
                  -->
                    <span
                      v-if="$slots.currency"
                      data-slot="quick-action-currency"
                      class="flex max-w-full shrink-0 items-center"
                    >
                      <slot name="currency" />
                    </span>
                    <span
                      v-else-if="marks?.code"
                      data-slot="amount-tail"
                      aria-hidden="true"
                      class="text-muted-foreground shrink-0 font-mono text-sm font-medium tracking-[0.06em]"
                      >{{ marks.code }}</span
                    >
                  </span>
                </span>
              </template>
            </FormField>

            <QuickAmountGrid
              v-if="!props.awaitingAccount && !props.rowAmounts"
              :amounts="props.quickAmounts"
              :code="props.code"
              :scale="props.scale"
              :locale="props.locale"
              :aria-label="props.quickLabel"
              @pick="emit('update:amount', $event)"
            />

            <div v-if="!props.awaitingAccount || !props.types.length" class="flex flex-col gap-2">
              <slot v-if="!props.types.length" name="accounts" />
              <slot v-if="!props.awaitingAccount" name="fields" />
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
          </div>

          <!-- Save follows the last field in the tab order, even when it stands at the top. -->
          <header
            v-if="props.barAction"
            data-slot="spend-nav"
            class="border-border @container order-first flex shrink-0 items-center justify-between gap-2 border-b px-4 py-2"
          >
            <button
              type="button"
              data-swipe-ignore
              data-slot="quick-action-close"
              :aria-label="props.closeLabel"
              class="text-muted-foreground hover:bg-surface-sunken focus-visible:outline-ring -ml-2 grid size-11 shrink-0 place-items-center rounded-full focus-visible:outline-2"
              @click="emit('update:open', false)"
            >
              <XIcon aria-hidden="true" class="size-5" />
            </button>
            <DialogTitle data-slot="quick-action-title" class="sr-only outline-none">
              {{ props.title }}
            </DialogTitle>
            <Button
              data-swipe-ignore
              data-slot="quick-action-confirm"
              variant="ghost"
              class="text-accent-foreground h-auto min-h-11 min-w-0 px-2 text-base font-semibold whitespace-normal"
              :disabled="props.waits || Boolean(props.heldBy)"
              :aria-describedby="props.heldBy ? heldId : undefined"
              :pending="props.busy"
              :pending-label="props.busyLabel"
              @mousedown="byTouch() && $event.preventDefault()"
              @click="press"
            >
              {{ props.confirmLabel }}
            </Button>
          </header>

          <!-- Under the fields and never over them; it clears the home indicator. -->
          <div
            ref="footer"
            data-slot="quick-action-footer"
            class="bg-surface-raised shrink-0"
            :class="
              props.rowAmounts
                ? 'px-[16px] pb-[max(12px,env(safe-area-inset-bottom))]'
                : 'px-4 pt-2 pb-[max(1rem,env(safe-area-inset-bottom))]'
            "
          >
            <p :id="heldId" role="status" class="text-ink text-sm" :class="props.heldBy && 'pb-2'">
              {{ props.heldBy }}
            </p>
            <slot name="above" />
            <!--
              A finger on it leaves the cursor in its field: a phone would take
              the keys down under the press, and the button would go from under
              the finger with them.

              The button the sheet exists for is a 48px target, never the 32px
              default. Another way on, where there is one, stands before it and
              goes over it when the two do not fit.
            -->
            <div class="flex flex-wrap gap-2">
              <slot name="beside" />
              <Button
                v-if="props.confirmLabel && !props.barAction"
                data-slot="quick-action-confirm"
                size="lg"
                class="h-auto min-w-0 grow max-w-full whitespace-normal"
                :class="props.rowAmounts ? 'min-h-[48px] px-3 py-1' : 'min-h-12 basis-40 py-2'"
                :disabled="props.waits || Boolean(props.heldBy)"
                :pending="props.busy"
                :pending-label="props.busyLabel"
                :aria-describedby="props.heldBy ? heldId : undefined"
                @mousedown="byTouch() && $event.preventDefault()"
                @click="press"
              >
                {{ props.confirmLabel }}
              </Button>
            </div>
          </div>
        </Motion>
      </DialogContent>
    </DialogPortal>
  </DialogRoot>
</template>

<style>
/* Let the wait extend towards the empty middle of the bar. The action
   itself keeps the same target before, during and after the press. */
[data-slot='spend-nav'] [data-pending-look='words'] {
  background-color: transparent;
}

[data-slot='spend-nav'] [data-pending-look='words']:focus-visible {
  outline: none;

  [data-slot='button-pending'] {
    outline: 2px solid var(--ring);
    outline-offset: 2px;
  }
}

[data-slot='spend-nav'] [data-slot='button-pending'] {
  left: auto;
  width: max-content;
  min-width: 100%;
  border-radius: inherit;
  background-color: var(--muted);
}

/* At large text sizes the ring fits above the word within the same row. */
@container (width < 13rem) {
  [data-slot='spend-nav'] [data-slot='button-pending'] {
    flex-direction: column;
    justify-content: center;
    gap: 0.125em;
    padding-inline: 0;
    font-size: min(1em, 9.375cqw);
  }
}
</style>
