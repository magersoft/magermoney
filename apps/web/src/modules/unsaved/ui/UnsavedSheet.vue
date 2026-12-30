<script setup lang="ts">
/**
 * The writes that were not saved, one card each: what it was and what it was
 * about, how much, when it was made, and why the server would not take it.
 * Then what the person can do — the same three buttons in the same order on
 * every card, none of them louder than the others: which one is right depends
 * on the write, and the list does not guess. Outlined, not `secondary`: that
 * fill is the sunken surface the card itself is drawn in, and the buttons
 * would read as plain text.
 *
 * An edit whose record was changed elsewhere since shows both values, and its two
 * buttons say which of them stays (ADR 0031). Either way the rest of the edit is saved.
 * A deletion refused for the same reason shows what is there now and what it was, and
 * asks again: delete it or keep it.
 *
 * A write that came late over a balance asks whether the person had counted what has come
 * since (ADR 0008): the operations stand in the card by name, and each button is an
 * answer with the number it records. While amounts are hidden there is only the way to
 * see them, for the numbers are the question.
 *
 * When a card goes, focus moves to the card that takes its place, so a
 * keyboard does not fall out of the sheet; the last one closes it.
 *
 * While amounts are hidden, sending again and letting go ask to show them
 * first. Putting right does not: it only opens a form, and the form asks.
 */
import { computed, nextTick, ref, watch } from 'vue';
import { useQueryClient } from '@tanstack/vue-query';
import { RefusedSpend } from '@/modules/plan';
import { sendUnsaved } from '@/shared/api/unsaved-writes';
import { useUnsavedWords } from './unsaved-words';
import {
  Button,
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
  amountsHidden,
  revealFirst,
  untilNextSheet,
  useToast,
} from '@magermoney/ui';
import { useCurrencies } from '@/modules/currencies';
import { formatDateTime, type DateLocale } from '@/shared/dates/format';
import { useWriteWait } from '@/shared/api/use-write-wait';
import { ChangedRows } from '@/shared/forms';
import ReadProblem from '@/shared/layout/ReadProblem.vue';
import AmountText from '@/shared/money/AmountText.vue';
import { formatMoney } from '@/shared/money/format';
import type { MovedAnswer } from '@/shared/api/unsaved-writes';
import type { UnsavedRow } from '../application/describe-unsaved';
import { useUnsavedRows } from '../application/use-unsaved-rows';
import { useUnsavedWrites } from '../application/use-unsaved-writes';
import { goneKey, KIND_KEYS } from './labels';
import MovedQuestionText from './MovedQuestionText.vue';

const props = defineProps<{ open: boolean }>();
const emit = defineEmits<{ 'update:open': [open: boolean]; fix: [row: UnsavedRow] }>();

const qc = useQueryClient();
const { t, locale } = useUnsavedWords();
const uiLocale = computed(() => locale.value as DateLocale);
const { toast } = useToast();
const currencies = useCurrencies();
const { writes, retry, keepNow, answer, dismiss } = useUnsavedWrites();
const { rows, problems } = useUnsavedRows(writes);
const PROBLEM_KEYS = {
  accounts: 'accounts.balance.accountsProblem',
  sources: 'unsaved.sourcesProblem',
} as const;

/** What the two buttons of a card say: over a write, over an edit and over a deletion of a changed record. */
const ACTIONS = {
  write: { send: 'unsaved.action.retry', drop: 'unsaved.action.dismiss' },
  edit: { send: 'form.changed.saveMine', drop: 'form.changed.keepTheirs' },
  deletion: { send: 'unsaved.action.delete', drop: 'unsaved.action.keep' },
} as const;
const act = ({ changed }: UnsavedRow) =>
  !changed ? 'write' : changed.deletion ? 'deletion' : 'edit';

/* Every write that asks can be left out; what that answers is said only beside the question. */
const dropKey = (row: UnsavedRow) =>
  !row.reasonKey?.startsWith('unsaved.moved.')
    ? ACTIONS[act(row)].drop
    : row.moved && !amountsHidden()
      ? row.moved.drop
      : 'unsaved.moved.drop';

const sending = ref<string[]>([]);
/** Which button of each card was pressed: that one waits, and the others of the card are held. */
const pressed = ref<Record<string, MovedAnswer | 'retry' | 'dismiss'>>({});
const waits = (row: UnsavedRow, press: string) =>
  sending.value.includes(row.id) && pressed.value[row.id] === press;
const wait = useWriteWait(() => props.open);
/**
 * The write that was sent again and refused again: said once, politely, since
 * its card already shows why. Kept by its id, so the words are the ones the
 * card has now. Hiding amounts ends it: the region would only read itself out
 * once more.
 */
const refusedAgain = ref<string>();
const announcement = computed(() => {
  const row = rows.value.find((r) => r.id === refusedAgain.value);
  if (!row) return '';
  const reasonKey = row.reasonKey ?? goneKey(row.kind);
  return t('unsaved.refusedAgain', { reason: reasonKey ? t(reasonKey) : '' });
});
watch(amountsHidden, (hidden) => {
  if (hidden) refusedAgain.value = undefined;
});
const cards = ref<HTMLElement[]>([]);

const flowOf = (row: UnsavedRow) => (row.kind.startsWith('inflow') ? 'in' : undefined);
const money = (
  { value, currency }: { value: string; currency: string },
  look: { flow?: 'in' | undefined; signed?: boolean } = {},
) => {
  const known = currencies.value.find((c) => c.code === currency);
  return formatMoney(value, currency, uiLocale.value, {
    kind: known?.kind,
    scale: known?.scale,
    symbol: known?.symbol,
    ...look,
  });
};
const madeAt = (at: number) => new Date(at).toISOString();
const titleId = (row: UnsavedRow) => `unsaved-${row.id}-what`;

watch(
  () => rows.value.length,
  (count) => {
    if (count === 0) emit('update:open', false);
  },
);

/** Focus goes to the card now in the gone card's place, or the one before it at the end. */
async function refocus(index: number) {
  await nextTick();
  const next = cards.value[Math.min(index, cards.value.length - 1)];
  next?.focus();
}

async function sendAgain(
  row: UnsavedRow,
  index: number,
  send = retry,
  press: MovedAnswer | 'retry' | 'dismiss' = 'retry',
) {
  if (!revealFirst()) return;
  pressed.value[row.id] = press;
  sending.value = [...sending.value, row.id];
  refusedAgain.value = undefined;
  const answered = wait.begin();
  try {
    if ((await send(row.id)) === 'parked') untilNextSheet(toast(t('offline.saved')));
    await refocus(index);
  } catch {
    refusedAgain.value = row.id;
  } finally {
    answered();
    sending.value = sending.value.filter((id) => id !== row.id);
  }
}

async function letGo(row: UnsavedRow, index: number) {
  if (row.changed) return sendAgain(row, index, keepNow, 'dismiss');
  if (!revealFirst()) return;
  dismiss(row.id);
  await refocus(index);
}

const reply = (row: UnsavedRow, index: number, choice: MovedAnswer | 'dismiss') =>
  choice === 'dismiss'
    ? letGo(row, index)
    : sendAgain(row, index, (id: string) => answer(id, choice), choice);
</script>

<template>
  <Sheet :open="open" @update:open="(v) => emit('update:open', v)">
    <SheetContent
      side="bottom"
      class="mx-auto max-h-[85dvh] w-full max-w-lg overflow-y-auto rounded-t-2xl"
      data-testid="unsaved-sheet"
      :close-label="t('sheet.close')"
    >
      <SheetHeader>
        <SheetTitle>{{ t('unsaved.title') }}</SheetTitle>
        <SheetDescription>{{ t('unsaved.description') }}</SheetDescription>
      </SheetHeader>
      <!-- Above the cards: a write an old version made is better sent by the new one. -->
      <slot name="update" />
      <!-- Why the cards below do not name what they are about. -->
      <ReadProblem
        v-for="p in problems"
        :key="p.of"
        class="mx-4"
        :state="p.state"
        :title="t(PROBLEM_KEYS[p.of])"
        :pending="p.retrying"
        :data-testid="`unsaved-${p.of}-problem`"
        @retry="p.retry"
      />

      <ul class="flex list-none flex-col gap-3 p-0 px-4 pb-[max(1rem,env(safe-area-inset-bottom))]">
        <li
          v-for="(row, index) in rows"
          :key="row.id"
          ref="cards"
          tabindex="-1"
          :aria-labelledby="titleId(row)"
          :data-testid="`unsaved-row-${row.id}`"
          class="bg-surface-sunken focus-visible:outline-ring rounded-xl p-4 outline-offset-2 focus-visible:outline-2"
        >
          <div class="flex items-baseline justify-between gap-3">
            <p :id="titleId(row)" class="min-w-0 text-sm font-semibold">
              {{ t(KIND_KEYS[row.kind]) }}
              <span v-if="row.subject" class="text-muted-foreground font-normal">
                · {{ row.subject }}</span
              >
            </p>
            <AmountText
              v-if="row.amount"
              class="shrink-0 font-mono text-[15px] tabular-nums"
              :flow="flowOf(row)"
              :text="money(row.amount, { flow: flowOf(row) })"
              :code="row.amount.currency"
            />
          </div>
          <p class="text-muted-foreground mt-0.5 font-mono text-xs tracking-[0.04em]">
            <time :datetime="madeAt(row.madeAt)">{{
              formatDateTime(madeAt(row.madeAt), uiLocale)
            }}</time>
          </p>
          <p v-if="row.subjectGone" class="text-warning mt-3 text-sm font-medium">
            {{ t(goneKey(row.kind)) }}
          </p>
          <p
            v-if="row.reasonKey && !(row.moved && !amountsHidden())"
            class="mt-1 text-sm"
            :class="{ 'mt-3': !row.subjectGone }"
          >
            {{ t(row.reasonKey) }}
          </p>
          <RefusedSpend
            v-if="row.fix?.form === 'spend' && !row.canRetry && !amountsHidden()"
            :draft="row.fix.draft"
            :busy="waits(row, 'retry')"
            @answer="
              (input, accountAmount) =>
                sendAgain(row, index, (id) =>
                  sendUnsaved(qc, id, ({ variables }) => ({
                    ...(variables as object),
                    input,
                    accountAmount,
                  })),
                )
            "
          />
          <ChangedRows
            v-if="row.changed"
            class="mt-3"
            :changed="row.changed"
            :say="row.changed.say"
            :deletion="row.changed.deletion"
          />
          <p v-if="row.changed?.rest" class="mt-3 text-sm">
            {{ t('form.changed.rest') }}
          </p>
          <MovedQuestionText
            v-if="row.moved && !amountsHidden()"
            :question="row.moved"
            :made-at="madeAt(row.madeAt)"
            :money="money"
            :data-testid="`unsaved-moved-${row.id}`"
          />
          <div class="mt-3 flex flex-wrap gap-2">
            <Button
              v-if="row.moved && amountsHidden()"
              type="button"
              variant="outline"
              class="min-h-9 px-3 pointer-coarse:min-h-11"
              :aria-describedby="titleId(row)"
              :data-testid="`unsaved-reveal-${row.id}`"
              @click="revealFirst()"
            >
              {{ t('unsaved.moved.reveal') }}
            </Button>
            <template v-else-if="row.moved">
              <Button
                v-for="choice in row.moved.choices"
                :key="choice.answer"
                type="button"
                variant="outline"
                class="min-h-9 px-3 pointer-coarse:min-h-11"
                :disabled="sending.includes(row.id)"
                :pending="waits(row, choice.answer)"
                :pending-label="t('pending.sending')"
                :aria-describedby="titleId(row)"
                :data-testid="`unsaved-${choice.answer}-${row.id}`"
                @click="reply(row, index, choice.answer)"
              >
                {{ t(choice.key, choice.amount ? { amount: money(choice.amount) } : {}) }}
              </Button>
              <Button
                v-if="row.moved.enter"
                type="button"
                variant="outline"
                class="min-h-9 px-3 pointer-coarse:min-h-11"
                :disabled="sending.includes(row.id)"
                :aria-describedby="titleId(row)"
                :data-testid="`unsaved-enter-${row.id}`"
                @click="emit('fix', { ...row, fix: row.moved.enter })"
              >
                {{ t('unsaved.moved.noEnter') }}
              </Button>
            </template>
            <Button
              v-if="row.fix"
              type="button"
              variant="outline"
              class="min-h-9 px-3 pointer-coarse:min-h-11"
              :aria-describedby="titleId(row)"
              :data-testid="`unsaved-fix-${row.id}`"
              @click="emit('fix', row)"
            >
              {{ t('unsaved.action.fix') }}
            </Button>
            <Button
              v-if="row.canRetry"
              type="button"
              variant="outline"
              class="min-h-9 px-3 pointer-coarse:min-h-11"
              :disabled="sending.includes(row.id)"
              :pending="waits(row, 'retry')"
              :pending-label="t(act(row) === 'deletion' ? 'pending.deleting' : 'pending.sending')"
              reserve
              :aria-describedby="titleId(row)"
              :data-testid="`unsaved-retry-${row.id}`"
              @click="sendAgain(row, index)"
            >
              {{ t(ACTIONS[act(row)].send) }}
            </Button>
            <Button
              v-if="dropKey(row) !== null"
              type="button"
              variant="ghost"
              class="min-h-9 px-3 pointer-coarse:min-h-11"
              :disabled="Boolean(row.changed || row.moved) && sending.includes(row.id)"
              :pending="waits(row, 'dismiss')"
              :pending-label="t('pending.sending')"
              reserve
              :aria-describedby="titleId(row)"
              :data-testid="`unsaved-dismiss-${row.id}`"
              @click="letGo(row, index)"
            >
              {{ t(dropKey(row) ?? '') }}
            </Button>
          </div>
        </li>
      </ul>
      <p class="sr-only" aria-live="polite" data-testid="unsaved-announce">
        {{ announcement }}
      </p>
    </SheetContent>
  </Sheet>
</template>
