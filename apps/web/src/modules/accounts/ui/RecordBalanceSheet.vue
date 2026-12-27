<script setup lang="ts">
/**
 * "How much is on it now." The same quick-action sheet the expense, the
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
import { computed, ref, shallowRef, watch } from 'vue';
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
  InputRow,
  NoteRow,
  QuickActionSheet,
  revealFirst,
  useToast,
} from '@magermoney/ui';
import { useCurrencies } from '@/modules/currencies';
import { ApiError } from '@/shared/api/client';
import { errorKeyFor } from '@/shared/api/error-messages';
import { SavedBeforeError } from '@/shared/api/idempotency';
import { fromLocalInputKeeping, toLocalInput, type DateLocale } from '@/shared/dates/format';
import { SavedBefore, useWriteHold } from '@/shared/forms';
import { formatMoney } from '@/shared/money/format';
import { balanceChange } from '../application/balance-change';
import { useLastSeenAccount } from '../application/use-accounts';
import {
  useDeleteBalance,
  useEditBalance,
  useRecordBalance,
} from '../application/use-record-balance';

const props = defineProps<{
  accountId: string;
  open: boolean;
  entry?: BalanceEntryDto;
  /**
   * What a balance the server refused held, to put right and send again as a
   * new one (the list of unsaved writes). A date it carried was one the person
   * set, so it is sent again unless they change it.
   */
  draft?: RecordBalanceInput;
}>();
const emit = defineEmits<{
  'update:open': [open: boolean];
  /** The balance went out, or was parked to go out: whoever opened the sheet with a draft can let the old one go. */
  saved: [];
}>();

const { t, locale } = useI18n();
const { toast } = useToast();
const { account, gone } = useLastSeenAccount(() => props.accountId);
const currencies = useCurrencies();
/**
 * A plain computed rather than an inline `as 'ru' | 'en'` cast in the
 * template: the eslint-plugin-vue template parser misreads the union type's
 * `|` inside a bound attribute as a (deprecated) filter pipe.
 */
const uiLocale = computed(() => locale.value as DateLocale);
const currency = computed(() => currencies.value.find((c) => c.code === account.value?.currency));
const code = computed(() => account.value?.currency ?? '');
const scale = computed(() => currency.value?.scale ?? 2);
const allowNegative = computed(
  () => account.value?.kind === 'card' && account.value.cardType === 'credit',
);

const amount = ref('');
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
/** Why the press on the button was refused over the date, until it is changed: by the server or here. */
const dateRefusal = shallowRef<ApiError | 'missing'>();
const dateUnfinished = ref(false);
watch(
  () => props.open,
  (open) => {
    if (!open) return;
    const draft = props.entry ? undefined : props.draft;
    amount.value = props.entry?.amount ?? draft?.amount ?? '';
    recordedAt.value = toLocalInput(
      props.entry?.recordedAt ?? draft?.recordedAt ?? new Date().toISOString(),
    );
    note.value = props.entry?.note ?? draft?.note ?? '';
    dateTouched.value = draft?.recordedAt !== undefined;
    draftAt.value = draft?.recordedAt;
    dateRefusal.value = undefined;
  },
  { immediate: true },
);
function setDate(value: string) {
  recordedAt.value = value;
  dateTouched.value = true;
  dateRefusal.value = undefined;
}

const dateError = computed(() => {
  if (dateRefusal.value === 'missing') return t('form.dateRequired');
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
const money = (value: string) =>
  formatMoney(value, code.value, uiLocale.value, {
    kind: currency.value?.kind,
    scale: scale.value,
    symbol: currency.value?.symbol,
  });
const change = computed(() => {
  const diff = amountsHidden() ? null : balanceChange(before.value, amount.value);
  if (diff === null) return null;
  if (/^-?0(\.0+)?$/.test(diff)) return { tone: 'none', text: t('accounts.balance.unchanged') };
  const negative = diff.startsWith('-');
  return {
    tone: negative ? 'down' : 'up',
    text: `${negative ? '−' : '+'}${money(diff.replace(/^-/, ''))}`,
  };
});

const { record, isPending: recording } = useRecordBalance();
const { edit, isPending: editing } = useEditBalance();
const { remove } = useDeleteBalance();
/** The first try is saved with other values: `SavedBefore` asks what to do about it. */
const saved = shallowRef<SavedBeforeError>();
const hold = useWriteHold(() => props.open);
const busy = computed(() => hold.held.value || recording.value || editing.value);
const confirmDelete = ref(false);

const DATE_CODES = new Set(['recorded_in_future', 'recorded_before_previous']);

async function submit() {
  if (busy.value || gone.value || amount.value === '' || dateUnfinished.value || dateError.value)
    return;
  if (recordedAt.value === '') {
    dateRefusal.value = 'missing';
    return;
  }
  const letGo = hold.take();
  if (!letGo) return;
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
    let parked = false;
    const input = { ...details, amount: amount.value };
    if (props.entry) {
      const patch = props.entry.amount === amount.value ? details : input;
      parked = (await edit(props.accountId, props.entry.id, patch)) === 'parked';
    } else parked = (await record(props.accountId, input)) === 'parked';
    emit('saved');
    emit('update:open', false);
    if (parked) toast(t('offline.saved'));
  } catch (e) {
    letGo();
    if (e instanceof SavedBeforeError) {
      saved.value = e;
      return;
    }
    if (e instanceof ApiError && DATE_CODES.has(e.code)) dateRefusal.value = e;
    else toast(() => t(errorKeyFor(e, 'accounts.balance.failed')));
  }
}
async function del() {
  if (!props.entry || !revealFirst()) return;
  try {
    const outcome = await remove(props.accountId, props.entry.id);
    emit('update:open', false);
    if (outcome === 'parked') toast(t('offline.deleted'));
  } catch (e) {
    toast(() => t(errorKeyFor(e, 'accounts.balance.failed')));
  }
}
function openSaved() {
  emit('saved');
  emit('update:open', false);
}
</script>

<template>
  <QuickActionSheet
    :open="props.open"
    :title="props.entry ? t('accounts.balance.editTitle') : t('accounts.balance.title')"
    :description="account?.name"
    :amount="amount"
    :amount-label="t('accounts.balance.amount')"
    :code="code"
    :scale="scale"
    :locale="uiLocale"
    :allow-negative="allowNegative"
    :confirm-label="t('accounts.balance.save')"
    :close-label="t('accounts.balance.close')"
    :confirm-disabled="busy || gone || amount === '' || Boolean(dateError)"
    data-testid="balance-form"
    @update:open="emit('update:open', $event)"
    @update:amount="amount = $event"
    @confirm="submit"
  >
    <template #currency>
      <p
        data-testid="balance-currency"
        class="text-muted-foreground flex min-h-11 items-center px-1 font-mono text-sm font-medium tracking-[0.06em] uppercase"
      >
        <span class="sr-only">{{ t('accounts.balance.currency') }}: </span>
        {{ code }}
      </p>
    </template>

    <template #fields>
      <!-- Nowhere to write it any more, and still not taken away: the person may want the number. -->
      <p
        v-if="gone"
        role="alert"
        class="text-destructive -mt-2 mb-1 text-sm"
        data-testid="balance-account-gone"
      >
        {{ t('accounts.balance.accountGone') }}
      </p>
      <!--
        Before and after, on one line: the old balance quiet on the left, the
        change it makes on the right in the colour of its direction. Only the
        change is a live region: the old balance does not move, and repeating
        it on every keystroke would bury the one thing that does.
      -->
      <p
        v-if="before !== null || amountsHidden()"
        class="text-muted-foreground -mt-2 mb-1 flex min-h-6 items-baseline justify-between gap-3 pr-1 text-sm"
      >
        <span data-testid="balance-before"
          >{{ t('accounts.balance.before') }}
          <span class="text-ink font-mono tabular-nums">{{ money(before ?? '0') }}</span></span
        >
        <span aria-live="polite">
          <span
            v-if="change"
            data-testid="balance-change"
            class="font-medium"
            :class="{
              'font-mono tabular-nums': change.tone !== 'none',
              'text-positive': change.tone === 'up',
              'text-negative': change.tone === 'down',
            }"
            >{{ change.text }}</span
          >
        </span>
      </p>

      <InputRow
        :model-value="recordedAt"
        :label="t('accounts.balance.recordedAt')"
        type="datetime-local"
        :error="dateError"
        :invalid-text="t('form.dateTimeUnfinished')"
        data-testid="balance-recorded-at"
        @invalid-change="dateUnfinished = $event"
        @update:model-value="setDate"
      />
      <NoteRow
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
