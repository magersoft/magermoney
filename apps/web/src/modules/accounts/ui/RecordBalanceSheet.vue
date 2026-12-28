<script setup lang="ts">
/**
 * "How much is on it now." The first thing the "+" opens, and what an account's
 * own button opens for that account. Without an `accountId` the account is
 * chosen here, one tap on a list under the amount; nothing is chosen for the
 * person, because a balance written to the wrong account is worse than a tap.
 * With one account there is nothing to choose.
 *
 * The same quick-action sheet the expense, the
 * transfer and the inflow are written in: the amount first and largest, the
 * account's currency beside it, the rest as rows. Editing the latest entry
 * reuses it.
 *
 * What makes it this sheet and no other is the line under the amount: what the
 * account held before, and how far the number being typed moves it. A balance
 * typed by hand is a correction, and a correction is read as a difference —
 * «на 2 500 больше, чем было» is what tells a typo from the truth.
 *
 * A date the server would refuse is said at the date field, not in a toast
 * that is gone before the field is found: the future is caught before it is
 * sent, and a date earlier than the entry before it comes back from the server
 * (it alone knows the previous entry when one is being edited) and lands on
 * the same field.
 *
 * Deleting the entry asks first, the way deleting an expense does: the entry
 * does not come back, and the account's balance falls back to the one before
 * it, so a stray tap would quietly change capital.
 *
 * It is also the example of a form while amounts are hidden (TASK-116). The
 * amount's field and Save look after themselves. What this sheet adds is its
 * own: a change says which way the money went, so it is not worked out at all;
 * a note is free text and may hold a sum, so it is a `NoteRow`; deleting asks
 * to show amounts first.
 */
import { computed, nextTick, ref, shallowRef, useTemplateRef } from 'vue';
import { useI18n } from 'vue-i18n';
import type { BalanceEntryDto, RecordBalanceInput } from '@magermoney/contracts';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  amountsHidden,
  Button,
  FieldRow,
  InputRow,
  NoteRow,
  QuickActionSheet,
  revealFirst,
  Skeleton,
  useSheetStart,
  useToast,
  type SegmentedOption,
} from '@magermoney/ui';
import { useCurrencies } from '@/modules/currencies';
import { ApiError } from '@/shared/api/client';
import { errorKeyFor } from '@/shared/api/error-messages';
import { SavedBeforeError } from '@/shared/api/idempotency';
import type { RefusedWrite } from '@/shared/api/unsaved-writes';
import { fromLocalInputKeeping, toLocalInput, type DateLocale } from '@/shared/dates/format';
import { SavedBefore, useFormCheck, useWriteHold, useRecorded } from '@/shared/forms';
import ReadProblem from '@/shared/layout/ReadProblem.vue';
import { useReadRegion } from '@/shared/query/screen-state';
import { balanceChange } from '../application/balance-change';
import { useAccountMoney } from '../application/use-account-money';
import { ACCOUNTS_KEY, useAccounts, useLastSeenAccount } from '../application/use-accounts';
import {
  useDeleteBalance,
  useEditBalance,
  useRecordBalance,
} from '../application/use-record-balance';
import AccountPick from './AccountPick.vue';

const props = defineProps<{
  /** Whose balance it is. Left out, the person says it in the sheet. */
  accountId?: string;
  open: boolean;
  /** The operation segment, when the sheet is one of several. */
  types?: readonly SegmentedOption[];
  type?: string;
  entry?: BalanceEntryDto;
  /**
   * What a balance the server refused held, to put right and send again as a
   * new one (the list of unsaved writes). A date it carried was one the person
   * set, so it is sent again unless they change it.
   */
  draft?: RecordBalanceInput;
  /** Which write of that list the draft is of: it is sent on under its key, and let go once saved. */
  refused?: RefusedWrite;
}>();
const emit = defineEmits<{
  'update:open': [open: boolean];
  'update:type': [type: string];
  /** The balance went out, or was parked to go out: whoever opened the sheet with a draft can let that one go. */
  saved: [refused?: string];
}>();

const { t, locale } = useI18n();
const { toast } = useToast();
const { accounts } = useAccounts();
const active = computed(() => accounts.value.filter((a) => a.archivedAt === null));
const choosing = computed(() => props.accountId === undefined);
const picked = ref('');
/** The list is there until an account is chosen, and again when the person wants another one. */
const listOpen = ref(true);
/** With one account there is no question to ask. */
const only = computed(() => (active.value.length === 1 ? active.value[0]?.id : undefined));
const accountId = computed(() => props.accountId ?? (picked.value || only.value || ''));
const { account, gone } = useLastSeenAccount(accountId);
/**
 * The chosen account was deleted or archived on another device meanwhile. It
 * stays chosen, so that the person reads which one it was, and has to be
 * replaced by them: the one that is left is not the one they meant.
 */
const lost = computed(() => {
  if (!picked.value) return undefined;
  if (gone.value) return t('accounts.balance.pickedGone');
  return account.value?.archivedAt ? t('accounts.balance.pickedArchived') : undefined;
});
const nothingToChoose = computed(() => Boolean(only.value) && !lost.value);
/** The accounts are what the question is about, so without them the sheet says why there is none. */
const { state: accountsState, retry, retrying } = useReadRegion({ keys: () => [ACCOUNTS_KEY] });
const unread = computed(
  () => choosing.value && !only.value && !['ready', 'loading'].includes(accountsState.value),
);
const nowhere = computed(
  () => choosing.value && accountsState.value === 'ready' && active.value.length === 0,
);
/** What no press can mend: nowhere to write it to. */
const heldBy = computed(() => {
  if (nowhere.value) return t('accounts.balance.noAccounts');
  if (unread.value) return t('accounts.balance.accountsProblem');
  return gone.value && !choosing.value ? t('accounts.balance.accountGone') : undefined;
});
const sheet = useTemplateRef<InstanceType<typeof QuickActionSheet>>('sheet');
const list = useTemplateRef<InstanceType<typeof AccountPick>>('list');
function pick(id: string) {
  picked.value = id;
  listOpen.value = false;
  sheet.value?.focusAmount();
}
async function pickAnother() {
  listOpen.value = true;
  await nextTick();
  list.value?.focus();
}
const currencies = useCurrencies();
/**
 * A plain computed rather than an inline `as 'ru' | 'en'` cast in the
 * template: the eslint-plugin-vue template parser misreads the union type's
 * `|` inside a bound attribute as a (deprecated) filter pipe.
 */
const uiLocale = computed(() => locale.value as DateLocale);
const currency = computed(() => currencies.value.find((c) => c.code === account.value?.currency));
const code = computed(() => account.value?.currency ?? '');
/** Before there is an account the amount may be any one of theirs: it is judged once it is known whose it is. */
const scale = computed(() =>
  account.value
    ? (currency.value?.scale ?? 2)
    : Math.max(2, ...currencies.value.map((c) => c.scale)),
);
const amount = ref('');
/** Only a credit card is below zero. Told at once, and only once it is known whose balance it is. */
const belowZero = computed(() => {
  const a = account.value;
  if (!a || !amount.value.startsWith('-') || (a.kind === 'card' && a.cardType === 'credit'))
    return undefined;
  return t('accounts.balance.notNegative');
});
const recordedAt = ref(toLocalInput(new Date().toISOString()));
const note = ref('');
/**
 * The `datetime-local` field only has minute precision, so its default value
 * ("now") is coarser than the server's own `now()` — sending it unconditionally
 * can make a fresh entry appear earlier than a sub-minute-old sibling (e.g. the
 * account's opening balance) and lose the "latest" race. Send `recordedAt` only
 * once the person has actually touched the field; otherwise the server stamps
 * the real, full-precision time.
 */
const dateTouched = ref(false);
/** The draft's own instant, which the minute-precision field cannot hold. */
const draftAt = ref<string>();
/** Why the server refused the date, until it is changed. */
const dateRefusal = shallowRef<ApiError>();
const dateUnfinished = ref(false);
const amountInvalid = ref(false);
/** Nothing is marked before the press, and the press marks everything that is wrong (Q-6). */
const { errors, check, forget } = useFormCheck({
  amount: () => {
    if (amount.value === '') return t('accounts.balance.amountRequired');
    return amountInvalid.value ? t('money.checkAmount', { scale: scale.value }) : belowZero.value;
  },
  account: () => {
    if (accountId.value === '') return t('accounts.balance.accountRequired');
    return lost.value;
  },
  date: () => {
    if (dateUnfinished.value) return t('form.dateTimeUnfinished');
    return recordedAt.value === '' ? t('form.dateRequired') : dateError.value;
  },
});
const { record, undoOf, fresh, isPending: recording } = useRecordBalance();
/** The first try is saved with other values: `SavedBefore` asks what to do about it. */
const saved = shallowRef<SavedBeforeError>();
/** Which refused write the question is about: the one open now may be another. */
let askedOf: string | undefined;
const hold = useWriteHold(() => props.open);
const written = useRecorded(hold.told);
useSheetStart(
  () => props.open,
  () => {
    fresh(props.refused?.key);
    saved.value = undefined;
    hold.opened();
    const draft = props.entry ? undefined : props.draft;
    amount.value = props.entry?.amount ?? draft?.amount ?? '';
    recordedAt.value = toLocalInput(
      props.entry?.recordedAt ?? draft?.recordedAt ?? new Date().toISOString(),
    );
    note.value = props.entry?.note ?? draft?.note ?? '';
    dateTouched.value = draft?.recordedAt !== undefined;
    draftAt.value = draft?.recordedAt;
    dateRefusal.value = undefined;
    picked.value = '';
    listOpen.value = true;
    forget();
  },
);
function setDate(value: string) {
  recordedAt.value = value;
  dateTouched.value = true;
  dateRefusal.value = undefined;
}

const dateError = computed(() => {
  if (dateRefusal.value) return t(errorKeyFor(dateRefusal.value, 'accounts.balance.failed'));
  if (!dateTouched.value || recordedAt.value === '') return undefined;
  const at = new Date(recordedAt.value).getTime();
  if (Number.isNaN(at)) return undefined;
  if (at > Date.now()) return t('errors.recordedInFuture');
  // A new entry goes after the newest one; an edited entry's neighbour is the server's to check.
  const latest = account.value?.balanceRecordedAt;
  if (!props.entry && latest && at < new Date(latest).getTime())
    return t('errors.recordedBeforePrevious');
  return undefined;
});

/** Editing the latest entry: the "before" is what that entry says now. */
const before = computed(() => props.entry?.amount ?? account.value?.balance ?? null);
const { money: moneyOf, needsCode } = useAccountMoney();
const money = (value: string) => moneyOf(value, code.value);
const change = computed(() => {
  const diff =
    amountsHidden() || belowZero.value ? null : balanceChange(before.value, amount.value);
  if (diff === null) return null;
  if (/^-?0(\.0+)?$/.test(diff)) return { tone: 'none', text: t('accounts.balance.unchanged') };
  const negative = diff.startsWith('-');
  return {
    tone: negative ? 'down' : 'up',
    text: `${negative ? '−' : '+'}${money(diff.replace(/^-/, ''))}`,
  };
});

const { edit, isPending: editing } = useEditBalance();
const { remove } = useDeleteBalance();
const busy = computed(() => hold.held.value || recording.value || editing.value);
const confirmDelete = ref(false);

const DATE_CODES = new Set(['recorded_in_future', 'recorded_before_previous']);

/** What a new balance is told by once it is written; the sheet may be open for another one by then. */
function wordsFor(value: string): () => string {
  const name = account.value?.name ?? '';
  const currency = code.value;
  return () =>
    amountsHidden()
      ? t('written.balanceHidden', { account: name })
      : t('written.balance', { account: name, amount: moneyOf(value, currency) });
}

async function submit() {
  if (busy.value || !check()) return;
  const letGo = hold.take();
  if (!letGo) return;
  const here = hold.here();
  const refused = props.refused?.id;
  saved.value = undefined;
  const details = {
    ...(dateTouched.value
      ? { recordedAt: fromLocalInputKeeping(recordedAt.value, draftAt.value) }
      : {}),
    note: note.value.trim() || null,
  };
  try {
    // A write made with no network is parked on the device rather than lost, so
    // the sheet closes and says so instead of waiting for a connection.
    const input = { ...details, amount: amount.value };
    const what = wordsFor(input.amount);
    let tell: () => void;
    if (props.entry) {
      const patch = props.entry.amount === amount.value ? details : input;
      const outcome = await edit(accountId.value, props.entry.id, patch);
      tell = () => {
        if (outcome === 'parked') toast(t('offline.saved'));
      };
    } else {
      const made = await record(accountId.value, input);
      tell = () =>
        written(
          made === 'parked' ? { parked: true, what } : { parked: false, what, undo: undoOf(made) },
        );
    }
    hold.done();
    emit('saved', refused);
    if (here()) emit('update:open', false);
    tell();
  } catch (e) {
    letGo();
    if (e instanceof SavedBeforeError && here()) {
      askedOf = refused;
      saved.value = e;
      return;
    }
    if (e instanceof ApiError && DATE_CODES.has(e.code) && here()) dateRefusal.value = e;
    else hold.told(toast(() => t(errorKeyFor(e, 'accounts.balance.failed'))));
  }
}
async function del() {
  if (!props.entry || !revealFirst()) return;
  const here = hold.here();
  const answered = hold.wait();
  try {
    const outcome = await remove(accountId.value, props.entry.id);
    if (here()) emit('update:open', false);
    if (outcome === 'parked') toast(t('offline.deleted'));
  } catch (e) {
    toast(() => t(errorKeyFor(e, 'accounts.balance.failed')));
  } finally {
    answered();
  }
}
function openSaved() {
  emit('saved', askedOf);
  emit('update:open', false);
}
</script>

<template>
  <QuickActionSheet
    ref="sheet"
    :open="props.open"
    :title="props.entry ? t('accounts.balance.editTitle') : t('accounts.balance.title')"
    :description="choosing && !nothingToChoose ? undefined : account?.name"
    :types="props.types"
    :type="props.type"
    :type-label="t('quick.type')"
    :amount="amount"
    :amount-label="t('accounts.balance.amount')"
    :amount-error="belowZero ?? errors.amount"
    :amount-invalid-text="t('money.checkAmount', { scale })"
    :code="code"
    :code-hint="t('form.accountCurrency')"
    :show-code="needsCode(code)"
    :scale="scale"
    :locale="uiLocale"
    allow-negative
    :confirm-label="t('accounts.balance.save')"
    :close-label="t('accounts.balance.close')"
    :busy="busy"
    :held-by="heldBy"
    data-testid="balance-form"
    @update:open="emit('update:open', $event)"
    @update:type="emit('update:type', $event)"
    @amount-invalid-change="amountInvalid = $event"
    @update:amount="amount = $event"
    @confirm="submit"
  >
    <template #fields>
      <!--
        Before and after, on one line: the old balance quiet on the left, the
        change it makes on the right in the colour of its direction; a minus
        never stays behind when its number goes to the next line. Only the
        change is a live region: the old balance does not move, and repeating
        it on every keystroke would bury the one thing that does.
      -->
      <p
        v-if="account && (before !== null || amountsHidden())"
        class="text-muted-foreground -mt-2 mb-1 flex min-h-6 flex-wrap items-baseline justify-between gap-x-3 pr-1 text-sm"
      >
        <span data-testid="balance-before"
          >{{ t('accounts.balance.before') }}
          <span class="text-ink tabular">{{ money(before ?? '0') }}</span></span
        >
        <span aria-live="polite">
          <span
            v-if="change"
            data-testid="balance-change"
            class="font-medium whitespace-nowrap"
            :class="{
              tabular: change.tone !== 'none',
              'text-positive': change.tone === 'up',
              'text-negative': change.tone === 'down',
            }"
            >{{ change.text }}</span
          >
        </span>
      </p>

      <template v-if="choosing && !nothingToChoose">
        <Button v-if="nowhere" as-child size="lg" class="h-auto min-h-12 whitespace-normal">
          <RouterLink
            to="/accounts/new"
            data-testid="balance-add-account"
            @click="emit('update:open', false)"
          >
            {{ t('accounts.add') }}
          </RouterLink>
        </Button>
        <Skeleton v-else-if="accountsState === 'loading'" class="h-14 w-full rounded-lg" />
        <ReadProblem
          v-else-if="unread"
          :state="accountsState"
          :title="t('accounts.balance.accountsProblem')"
          :pending="retrying"
          @retry="retry"
        />
        <AccountPick
          v-else-if="listOpen || !account"
          ref="list"
          :accounts="active"
          :model-value="accountId"
          :error="lost ?? errors.account"
          @update:model-value="pick"
        />
        <FieldRow
          v-else
          :label="t('accounts.balance.account')"
          :value="account.name"
          :error="lost"
          data-testid="balance-account"
          @open="pickAnother"
        />
      </template>

      <InputRow
        v-if="!nowhere"
        :model-value="recordedAt"
        :label="t('accounts.balance.recordedAt')"
        type="datetime-local"
        required
        :empty-text="t('form.dateEmpty')"
        :error="dateError ?? errors.date"
        :invalid-text="t('form.dateTimeUnfinished')"
        data-testid="balance-recorded-at"
        @invalid-change="dateUnfinished = $event"
        @update:model-value="setDate"
      />
      <NoteRow
        v-if="!nowhere"
        v-model="note"
        :label="t('accounts.balance.note')"
        :placeholder="t('accounts.balance.notePlaceholder')"
        maxlength="1000"
        data-testid="balance-note"
      />
    </template>

    <div v-if="props.entry" class="border-border/60 grid gap-2 border-t pt-3">
      <Button
        type="button"
        variant="ghost"
        class="text-destructive min-h-11"
        data-testid="balance-delete"
        @click="confirmDelete = revealFirst()"
      >
        {{ t('accounts.balance.delete') }}
      </Button>
    </div>

    <SavedBefore
      :failure="saved"
      :to="(made) => `/accounts/${made.accountId ?? accountId}`"
      @open="openSaved"
      @another="submit"
    />
  </QuickActionSheet>

  <AlertDialog v-model:open="confirmDelete">
    <AlertDialogContent>
      <AlertDialogHeader>
        <AlertDialogTitle>{{ t('accounts.balance.deleteTitle') }}</AlertDialogTitle>
        <AlertDialogDescription>{{ t('accounts.balance.deleteBody') }}</AlertDialogDescription>
      </AlertDialogHeader>
      <AlertDialogFooter>
        <AlertDialogCancel data-testid="balance-delete-cancel">
          {{ t('accounts.balance.cancel') }}
        </AlertDialogCancel>
        <AlertDialogAction data-testid="balance-delete-confirm" @click="del">
          {{ t('accounts.balance.delete') }}
        </AlertDialogAction>
      </AlertDialogFooter>
    </AlertDialogContent>
  </AlertDialog>
</template>
