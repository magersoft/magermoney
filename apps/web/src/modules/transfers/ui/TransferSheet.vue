<script setup lang="ts">
/**
 * Money from one account to another, on the reference's add-operation layout
 * (slide 13): what is sent is the first and largest field, the kind of
 * operation is the segment under it, and the accounts are rows.
 *
 * When currencies match the person types one number; when they differ, two,
 * with the day's rate as an offer to press and the realised rate shown once both are in —
 * the fee hides inside that rate. That arithmetic is unchanged.
 *
 * The currency beside the amount is the sending account's and only ever that:
 * a transfer cannot be made in a currency the account is not kept in, so there
 * is nothing to choose, and nothing to state until that account is picked.
 *
 * While amounts are hidden the accounts are told by name and currency, and
 * nothing worked out from the amounts is there: neither offer nor rate.
 */
import { computed, ref, shallowRef, watch } from 'vue';
import { accountNames } from './account-names';
import { useI18n } from 'vue-i18n';
import { formatDayAndMonth } from '@/shared/dates/format';
import { formatRate } from '@/shared/money/format';
import SuggestedAmount from '@/shared/money/SuggestedAmount.vue';
import { useTaken } from '@/shared/money/use-taken';
import type { CreateTransferInput, TransferDto } from '@magermoney/contracts';
import { Decimal, Money, deriveTransfer } from '@magermoney/domain';
import {
  announce,
  Button,
  InputRow,
  MoneyRow,
  NoteRow,
  QuickActionSheet,
  SelectRow,
  amountsHidden,
  useSheetStart,
  untilNextSheet,
  useToast,
  type AmountLocale,
  type SegmentedOption,
} from '@magermoney/ui';
import { useAccountMoney, useAccounts, useNamedAccounts } from '@/modules/accounts';
import { useCurrencies, useCurrencyRegistry } from '@/modules/currencies';
import { useRateSuggestion } from '@/modules/rates';
import { ApiError } from '@/shared/api/client';
import { errorKeyFor, queuedDeleteErrorKeyFor, staysFor } from '@/shared/api/error-messages';
import { RecordChangedError } from '@/shared/api/edits';
import { SavedBeforeError } from '@/shared/api/idempotency';
import type { RefusedWrite } from '@/shared/api/unsaved-writes';
import { fromLocalInputKeeping, toLocalInput, type DateLocale } from '@/shared/dates/format';
import {
  ChangedElsewhere,
  DeleteQuestion,
  SavedBefore,
  useDeleteQuestion,
  useFormCheck,
  useRecorded,
  useWriteHold,
  type Say,
} from '@/shared/forms';
import ReadProblem from '@/shared/layout/ReadProblem.vue';
import { transferChanges } from '../application/transfer-changes';
import {
  useCreateTransfer,
  useDeleteTransfer,
  useUpdateTransfer,
} from '../application/use-transfer-mutations';

const props = withDefaults(
  defineProps<{
    open: boolean;
    fromAccountId?: string;
    transfer?: TransferDto;
    types?: readonly SegmentedOption[];
    type?: string;
    /**
     * What a transfer the server refused held, to put right and send again as
     * a new one (the list of unsaved writes). A date it carried was one the
     * person set, so it is sent again unless they change it.
     */
    draft?: CreateTransferInput;
    /** Which write of that list the draft is of: it is sent on under its key, and let go once saved. */
    refused?: RefusedWrite;
  }>(),
  {
    fromAccountId: undefined,
    transfer: undefined,
    types: () => [],
    type: '',
    draft: undefined,
    refused: undefined,
  },
);
const emit = defineEmits<{
  'update:open': [open: boolean];
  'update:type': [type: string];
  /** The transfer went out, or was parked to go out: whoever opened the sheet with a draft can let that one go. */
  saved: [refused?: string];
}>();

const { t, locale } = useI18n();
/**
 * A plain computed rather than an inline `as 'ru' | 'en'` cast in the
 * template: the eslint-plugin-vue template parser misreads the union type's
 * `|` inside a bound attribute as a (deprecated) filter pipe.
 */
const uiLocale = computed(() => locale.value as DateLocale);
const amountLocale = computed(() => locale.value as AmountLocale);
const { toast } = useToast();
const { accounts } = useAccounts();
const labels = computed(() => accountNames(accounts.value));
const currencies = useCurrencies();
const registry = useCurrencyRegistry();
const { create, undoOf, fresh, isPending: creating } = useCreateTransfer();
const { update, isPending: updating } = useUpdateTransfer();
/** The first try is saved with other values: `SavedBefore` asks what to do about it. */
const saved = shallowRef<SavedBeforeError>();
/** The transfer being changed, as it was when the sheet opened, or as the person was last shown it. */
const asSeen = shallowRef<TransferDto>();
/** Changed elsewhere since then: `ChangedElsewhere` asks what to do about it. */
const changed = shallowRef<RecordChangedError>();
/** Which refused write the question is about: the one open now may be another. */
let askedOf: string | undefined;
const hold = useWriteHold('transfer', () => props.open);
const written = useRecorded(hold.told);
const busy = computed(() => hold.held.value || creating.value || updating.value);
const { remove } = useDeleteTransfer();
const question = useDeleteQuestion<TransferDto>();

const from = ref('');
const to = ref('');
const {
  unknown: accountsUnknown,
  gone,
  problem: accountsProblem,
  retry: askAccounts,
  retrying: askingAccounts,
} = useNamedAccounts(
  () => [from.value, to.value],
  () => Boolean(props.transfer),
);
const sent = ref('');
const received = ref('');
/** What arrived can be taken from the rate, and is true then only of what was sent and between these currencies. */
const arrived = useTaken(received);
const fee = ref('');
/** The person wrote an amount here: one of the two, or the fee. */
const moneyTyped = ref(false);
const occurredAt = ref(toLocalInput(new Date().toISOString()));
const note = ref('');
const sentInvalid = ref(false);
const secondaryInvalid = ref(false);
/** Nothing is marked before the press, and the press marks everything that is wrong (Q-6). */
const { errors, check, forget } = useFormCheck({
  sent: () => {
    if (sentInvalid.value)
      return t('money.checkAmount', { scale: scaleOf(fromAcc.value?.currency) });
    if (sent.value === '') return t('form.amountRequired');
    return new Decimal(sent.value).gt(0) ? undefined : t('form.amountPositive');
  },
  from: () => (from.value === '' ? t('transfers.fromRequired') : goneError(from.value)),
  to: () => {
    if (to.value === '') return t('transfers.toRequired');
    return to.value === from.value ? t('transfers.sameAccount') : goneError(to.value);
  },
  /* The fee may stay empty; what is typed there has to be an amount all the same. */
  second: () => {
    if (secondaryInvalid.value)
      return t('money.checkAmount', {
        scale: scaleOf((cross.value ? toAcc : fromAcc).value?.currency),
      });
    if (!cross.value) return undefined;
    if (received.value === '') return t('transfers.receivedRequired');
    return new Decimal(received.value).gt(0) ? undefined : t('form.amountPositive');
  },
  date: () => {
    if (dateUnfinished.value) return t('form.dateTimeUnfinished');
    return occurredAt.value === '' ? t('form.dateRequired') : undefined;
  },
});
/**
 * The `datetime-local` field only has minute precision, so its default value
 * ("now") is coarser than the server's own `now()` — sending it unconditionally
 * can make a fresh transfer appear earlier than a sub-minute-old sibling entry
 * and lose the "latest" race. Send `occurredAt` only once the person has
 * actually touched the field; otherwise the server stamps the real time.
 */
const dateTouched = ref(false);
const dateUnfinished = ref(false);
/** The draft's own instant, which the minute-precision field cannot hold. */
const draftAt = ref<string>();
/**
 * A draft carries what was sent and what arrived; a same-currency transfer is
 * typed as what was sent and the fee, so the fee is their difference. Only
 * when both accounts are kept in one currency: across currencies the
 * difference is no fee at all, and a person who then points the transfer at an
 * account in the sending currency would send it as one.
 */
function lostOnTheWay(draft: CreateTransferInput): string {
  const currencyOf = (id: string) => accounts.value.find((a) => a.id === id)?.currency;
  const code = currencyOf(draft.fromAccountId);
  if (draft.amountReceived === undefined || !code || code !== currencyOf(draft.toAccountId))
    return '';
  const unit = { code, kind: 'fiat', scale: 0 } as const;
  return Money.of(draft.amountSent, unit)
    .subtract(Money.of(draft.amountReceived, unit))
    .map((m) => (m.isZero() ? '' : m.toString()))
    .unwrapOr('');
}
const fromAcc = computed(() => accounts.value.find((a) => a.id === from.value));
const toAcc = computed(() => accounts.value.find((a) => a.id === to.value));
/** What is sent and what arrives are kept in, once both are known. */
const pair = computed(() =>
  fromAcc.value && toAcc.value ? `${fromAcc.value.currency} ${toAcc.value.currency}` : '',
);
let knownPair = '';
/**
 * What arrived was typed, or taken, for one pair of currencies; between others it
 * would go out as a number of the wrong money. An account that is not known yet
 * says nothing: the list may only be late, and what a draft held is still good.
 */
watch(pair, (now) => {
  if (now === '') return;
  if (knownPair !== '' && now !== knownPair) {
    received.value = '';
    arrived.fresh();
  }
  knownPair = now;
});
useSheetStart(
  () => props.open,
  () => {
    fresh(props.refused?.key);
    saved.value = undefined;
    changed.value = undefined;
    asSeen.value = props.transfer;
    hold.opened();
    const draft = props.transfer ? undefined : props.draft;
    from.value = props.transfer?.fromAccountId ?? draft?.fromAccountId ?? props.fromAccountId ?? '';
    to.value = props.transfer?.toAccountId ?? draft?.toAccountId ?? '';
    sent.value = props.transfer?.amountSent ?? draft?.amountSent ?? '';
    received.value = props.transfer?.amountReceived ?? draft?.amountReceived ?? '';
    fee.value = props.transfer?.fee ?? (draft ? lostOnTheWay(draft) : '');
    occurredAt.value = toLocalInput(
      props.transfer?.occurredAt ?? draft?.occurredAt ?? new Date().toISOString(),
    );
    note.value = props.transfer?.note ?? draft?.note ?? '';
    dateTouched.value = draft?.occurredAt !== undefined;
    draftAt.value = draft?.occurredAt;
    moneyTyped.value = false;
    arrived.fresh();
    knownPair = pair.value;
    forget();
  },
);
/** The accounts can arrive after the sheet opened with a draft: only then is its fee known. */
watch(accounts, () => {
  const draft = props.draft;
  if (!props.open || props.transfer || !draft || fee.value !== '') return;
  if (from.value === draft.fromAccountId && to.value === draft.toAccountId)
    fee.value = lostOnTheWay(draft);
});

function typeSent(value: string) {
  sent.value = value;
  arrived.drop();
  moneyTyped.value = true;
}

const active = computed(() =>
  accounts.value.filter(
    (a) => a.archivedAt === null || (props.transfer && (a.id === from.value || a.id === to.value)),
  ),
);
const scaleOf = (code: string | undefined) =>
  currencies.value.find((c) => c.code === code)?.scale ?? 2;
const cross = computed(() =>
  Boolean(fromAcc.value && toAcc.value && fromAcc.value.currency !== toAcc.value.currency),
);
/**
 * Whether both accounts are kept in one currency is not known before the list
 * has them, and what was sent would be written as what arrived. The button waits
 * for it, unless nothing about the money is being changed.
 */
const accountsLate = computed(() => accountsUnknown.value && (!props.transfer || moneyTyped.value));
/** Said where it stands in the way: a note is changed without a word about the accounts. */
const accountsUnread = computed(() =>
  busy.value || (props.transfer && !accountsLate.value) ? undefined : accountsProblem.value,
);
const { money, needsCode } = useAccountMoney();
const label = (a: (typeof accounts.value)[number]) =>
  t('transfers.option', {
    name: labels.value.get(a.id),
    balance: amountsHidden() ? a.currency : money(a.balance ?? '0', a.currency),
  });
const fromOptions = computed(() => active.value.map((a) => ({ value: a.id, label: label(a) })));
const toOptions = computed(() =>
  active.value.filter((a) => a.id !== from.value).map((a) => ({ value: a.id, label: label(a) })),
);

const suggested = useRateSuggestion(() =>
  cross.value && fromAcc.value && toAcc.value
    ? { amount: sent.value, from: fromAcc.value.currency, to: toAcc.value.currency }
    : undefined,
);
const realised = computed(() => {
  if (
    amountsHidden() ||
    !cross.value ||
    !fromAcc.value ||
    !toAcc.value ||
    sent.value === '' ||
    received.value === ''
  )
    return null;
  const f = registry.value.get(fromAcc.value.currency);
  const tc = registry.value.get(toAcc.value.currency);
  if (f.isErr() || tc.isErr()) return null;
  return deriveTransfer({
    amountSent: Money.of(sent.value, f.value),
    amountReceived: Money.of(received.value, tc.value),
  }).match(
    (d) => (d.realisedRate ? formatRate(d.realisedRate, uiLocale.value, true) : null),
    () => null,
  );
});
/* Deleted or archived on another device meanwhile: the rest of what was typed is still good for another account. */
function goneError(id: string): string | undefined {
  if (props.transfer || id === '') return undefined;
  const account = accounts.value.find((a) => a.id === id);
  if (!account) return gone(id) ? t('transfers.accountGone') : undefined;
  return account.archivedAt === null ? undefined : t('transfers.accountArchived');
}

/** What a new transfer sends and what arrives; within one currency a fee is taken off on the way. */
function amounts(): { amountSent: string; amountReceived?: string } {
  if (cross.value) return { amountSent: sent.value, amountReceived: received.value };
  if (fee.value === '' || fee.value === '0') return { amountSent: sent.value };
  const cur = registry.value
    .get(fromAcc.value!.currency)
    .unwrapOr({ code: 'X', kind: 'fiat' as const, scale: 2 });
  return {
    amountSent: sent.value,
    amountReceived: Money.of(sent.value, cur)
      .subtract(Money.of(fee.value, cur))
      .map((m) => m.toString())
      .unwrapOr(sent.value),
  };
}
/**
 * The API answers `transfer_not_latest` to both paths, but the advice differs:
 * an existing transfer can no longer be edited, while a new one simply needs a
 * later date than the balances already on its accounts.
 */
function messageFor(e: unknown): () => string {
  if (!props.transfer && e instanceof ApiError && e.code === 'transfer_not_latest')
    return () => t('errors.transferBackdated');
  return () => t(errorKeyFor(e, 'transfers.failed'));
}
/** What a new transfer is told by once it is written; the sheet may be open for another one by then. */
function wordsFor({ amountSent, amountReceived }: ReturnType<typeof amounts>): () => string {
  const names = { from: fromAcc.value?.name ?? '', to: toAcc.value?.name ?? '' };
  const codes = { from: fromAcc.value?.currency ?? '', to: toAcc.value?.currency ?? '' };
  return () => {
    if (amountsHidden()) return t('written.transferHidden', names);
    const left = money(amountSent, codes.from);
    return amountReceived === undefined
      ? t('written.transfer', { ...names, amount: left })
      : t('written.transferTwo', {
          ...names,
          sent: left,
          received: money(amountReceived, codes.to),
        });
  };
}
async function submit() {
  /* «One more» comes here past the button, so what holds the button is asked again. */
  if (busy.value || accountsLate.value || !check()) return;
  const letGo = hold.take();
  if (!letGo) return;
  const here = hold.here();
  const refused = props.refused?.id;
  saved.value = undefined;
  changed.value = undefined;
  const date = dateTouched.value
    ? { occurredAt: fromLocalInputKeeping(occurredAt.value, draftAt.value) }
    : {};
  const noteValue = note.value.trim() || null;
  try {
    // A transfer made or corrected with no network is parked on the device rather than lost,
    // so the sheet closes and says so instead of waiting for a connection.
    let tell = () => announce(t('pending.saved'));
    if (props.transfer) {
      const seen = asSeen.value ?? props.transfer;
      const patch = {
        ...transferChanges(
          seen,
          { sent: sent.value, received: received.value, fee: fee.value },
          fromAcc.value && toAcc.value ? (cross.value ? 'two' : 'one') : undefined,
        ),
        ...date,
        ...(noteValue === seen.note ? {} : { note: noteValue }),
      };
      if (Object.keys(patch).length > 0 && (await update(seen.id, patch, seen)) === 'parked')
        tell = () => untilNextSheet(toast(t('offline.saved')));
    } else {
      const money = amounts();
      const what = wordsFor(money);
      const made = await create({
        fromAccountId: from.value,
        toAccountId: to.value,
        ...money,
        ...date,
        note: noteValue,
      });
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
    if (hold.leftWith(e)) return;
    if (e instanceof SavedBeforeError) {
      askedOf = refused;
      saved.value = e;
      return;
    }
    if (e instanceof RecordChangedError) changed.value = e;
    else hold.told(toast(messageFor(e)));
  }
}
/**
 * Changed elsewhere since the sheet was opened. The sheet starts anew from the
 * record as it was shown just now, with what goes over it, and is sent again.
 */
function settle({ now }: RecordChangedError, over: object) {
  fill(now as unknown as TransferDto, over);
  void submit();
}
function fill(current: TransferDto, over: object) {
  const next = { ...current, ...over };
  asSeen.value = current;
  sent.value = next.amountSent;
  received.value = next.amountReceived;
  /* A fee is there within one currency, and is what did not arrive. */
  fee.value =
    current.fee !== null && 'amountReceived' in over
      ? new Decimal(next.amountSent).minus(next.amountReceived).toFixed()
      : (current.fee ?? '');
  arrived.fresh();
  note.value = next.note ?? '';
  occurredAt.value = toLocalInput(next.occurredAt);
  dateTouched.value = 'occurredAt' in over;
}
/** The transfer does not say how its accounts are called, nor what they are kept in. */
const says: Say = (field, of) => {
  const accountOf = (id: unknown) => accounts.value.find((a) => a.id === id);
  if (field === 'fromAccountId' || field === 'toAccountId') return accountOf(of[field])?.name;
  const id = { amountSent: 'fromAccountId', amountReceived: 'toAccountId', fee: 'fromAccountId' }[
    field
  ];
  const code = id && accountOf(of[id])?.currency;
  return code ? { value: String(of[field]), code } : undefined;
};
/** What arrived is a fact of its own only where it is not what was sent. */
const deletedBy = computed(() => {
  const { amountSent, amountReceived } = question.about.value ?? {};
  const both = amountSent !== amountReceived ? ['amountReceived'] : [];
  return ['amountSent', ...both, 'fromAccountId', 'toAccountId', 'occurredAt'];
});
const deleting = ref(false);
async function del(transfer: TransferDto) {
  const here = hold.here();
  deleting.value = true;
  const answered = hold.wait();
  try {
    const outcome = await remove(transfer);
    if (here()) emit('update:open', false);
    if (outcome === 'parked') untilNextSheet(toast(t('offline.deleted')));
    else announce(t('pending.deleted'));
  } catch (e) {
    if (props.open && here() && question.askAgain(e)) {
      const typed =
        moneyTyped.value || dateTouched.value || note.value !== (asSeen.value?.note ?? '');
      /* Under the question is the transfer as it is now, unless the person has begun to correct it. */
      if (!typed && question.about.value) fill(question.about.value, {});
    } else toast(() => t(queuedDeleteErrorKeyFor(e)), staysFor(queuedDeleteErrorKeyFor(e)));
  } finally {
    deleting.value = false;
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
    :open="props.open"
    :title="props.transfer ? t('transfers.editTitle') : t('transfers.sheetTitle')"
    :amount="sent"
    :amount-label="t('transfers.sent')"
    :amount-error="errors.sent"
    :amount-invalid-text="t('money.checkAmount', { scale: scaleOf(fromAcc?.currency) })"
    :code="fromAcc?.currency ?? ''"
    :code-hint="t('form.accountCurrency')"
    :show-code="fromAcc && needsCode(fromAcc.currency)"
    :scale="scaleOf(fromAcc?.currency)"
    :locale="amountLocale"
    :types="props.types"
    :type="props.type"
    :type-label="t('quick.type')"
    :confirm-label="props.transfer ? t('transfers.update') : t('transfers.save')"
    :close-label="t('transfers.cancel')"
    :busy="busy"
    :busy-label="t(props.transfer ? 'pending.saving' : 'pending.recording')"
    :waits="deleting"
    :held-by="accountsLate ? t('form.accountsLate') : undefined"
    data-testid="transfer-form"
    @update:open="emit('update:open', $event)"
    @update:amount="typeSent"
    @update:type="emit('update:type', $event)"
    @amount-invalid-change="sentInvalid = $event"
    @confirm="submit"
  >
    <template #accounts>
      <SelectRow
        v-model="from"
        :label="t('transfers.from')"
        :options="fromOptions"
        :placeholder="t('transfers.pick')"
        required
        :error="goneError(from) ?? errors.from"
        :disabled="Boolean(transfer)"
        wrap-disabled
        data-testid="transfer-from"
      />
      <SelectRow
        v-model="to"
        :label="t('transfers.to')"
        :options="toOptions"
        :placeholder="t('transfers.pick')"
        required
        :error="goneError(to) ?? errors.to"
        :disabled="Boolean(transfer)"
        wrap-disabled
        data-testid="transfer-to"
      />
      <ReadProblem
        v-if="accountsUnread"
        :state="accountsUnread"
        :title="t('accounts.balance.accountsProblem')"
        :pending="askingAccounts"
        @retry="askAccounts"
      />
    </template>
    <template #fields>
      <MoneyRow
        v-if="cross"
        :model-value="received"
        :label="`${t('transfers.received')} · ${toAcc?.currency}`"
        required
        :error="errors.second"
        :currency="toAcc?.currency"
        :scale="scaleOf(toAcc?.currency)"
        :locale="uiLocale"
        :invalid-text="t('money.checkAmount', { scale: scaleOf(toAcc?.currency) })"
        data-testid="transfer-received"
        @update:model-value="arrived.type"
        @invalid-change="secondaryInvalid = $event"
      />
      <MoneyRow
        v-else
        v-model="fee"
        :label="t('transfers.fee')"
        :optional="t('form.optional')"
        :currency="fromAcc?.currency"
        :scale="scaleOf(fromAcc?.currency)"
        :locale="uiLocale"
        :invalid-text="t('money.checkAmount', { scale: scaleOf(fromAcc?.currency) })"
        data-testid="transfer-fee"
        @update:model-value="moneyTyped = true"
        @invalid-change="secondaryInvalid = $event"
      />

      <SuggestedAmount
        v-if="suggested && toAcc"
        :source="
          t(suggested.stale ? 'suggest.staleRate' : 'suggest.rate', {
            date: formatDayAndMonth(suggested.date, uiLocale),
          })
        "
        :value="suggested.value"
        :text="money(suggested.value, toAcc.currency)"
        :field="received"
        approximate
        :stale="suggested.stale"
        :read-only="Boolean(transfer) || secondaryInvalid"
        data-testid="transfer-hint"
        @take="arrived.take"
      />
      <p v-if="realised" class="text-muted-foreground px-3 text-xs">
        {{ t('transfers.rate', { from: fromAcc?.currency, to: toAcc?.currency, rate: realised }) }}
      </p>

      <InputRow
        v-model="occurredAt"
        :label="t('transfers.occurredAt')"
        type="datetime-local"
        :empty-text="t('form.dateEmpty')"
        :invalid-text="t('form.dateTimeUnfinished')"
        required
        :error="errors.date"
        data-testid="transfer-occurred-at"
        @invalid-change="dateUnfinished = $event"
        @update:model-value="dateTouched = true"
      />
      <NoteRow v-model="note" :label="t('transfers.note')" maxlength="200" />
    </template>

    <Button
      v-if="transfer"
      type="button"
      variant="ghost"
      class="text-destructive min-h-11"
      :disabled="busy"
      :pending="deleting"
      :pending-label="t('pending.deleting')"
      data-testid="transfer-delete"
      @click="question.ask(asSeen ?? props.transfer)"
    >
      {{ t('transfers.delete') }}
    </Button>

    <SavedBefore :failure="saved" :to="() => '/transfers'" @open="openSaved" @another="submit" />
    <ChangedElsewhere
      :failure="changed"
      :say="says"
      @mine="settle($event, $event.mine)"
      @theirs="settle($event, $event.rest)"
    />
  </QuickActionSheet>

  <DeleteQuestion
    v-if="props.transfer"
    :question="question"
    :title="t('transfers.deleteTitle')"
    :body="t('transfers.deleteBody')"
    :confirm="t('transfers.delete')"
    :cancel="t('transfers.cancel')"
    :names="deletedBy"
    :say="says"
    testid="transfer-delete"
    @confirm="del"
  />
</template>
