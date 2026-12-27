<script setup lang="ts">
/**
 * Money from one account to another, on the reference's add-operation layout
 * (slide 13): what is sent is the first and largest field, the kind of
 * operation is the segment under it, and the accounts are rows.
 *
 * When currencies match the person types one number; when they differ, two,
 * with the day's rate as a hint and the realised rate shown once both are in —
 * the fee hides inside that rate. That arithmetic is unchanged.
 *
 * The currency beside the amount is the sending account's and only ever that:
 * a transfer cannot be made in a currency the account is not kept in.
 *
 * While amounts are hidden the accounts are told by name and currency, and
 * nothing worked out from the amounts is there: neither hint nor rate.
 */
import { computed, ref, shallowRef, watch } from 'vue';
import { useI18n } from 'vue-i18n';
import { formatRate, formatMoney, formatOwnMoney } from '@/shared/money/format';
import type { CreateTransferInput, TransferDto } from '@magermoney/contracts';
import { Money, deriveTransfer } from '@magermoney/domain';
import {
  Button,
  InputRow,
  MoneyRow,
  NoteRow,
  QuickActionSheet,
  SelectRow,
  amountsHidden,
  revealFirst,
  useToast,
  type AmountLocale,
  type SegmentedOption,
} from '@magermoney/ui';
import { useAccounts } from '@/modules/accounts';
import { useCurrencies, useCurrencyRegistry } from '@/modules/currencies';
import { useRates } from '@/modules/rates';
import { ApiError } from '@/shared/api/client';
import { errorKeyFor } from '@/shared/api/error-messages';
import { SavedBeforeError } from '@/shared/api/idempotency';
import { fromLocalInputKeeping, toLocalInput, type DateLocale } from '@/shared/dates/format';
import { SavedBefore, useWriteHold } from '@/shared/forms';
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
  }>(),
  { fromAccountId: undefined, transfer: undefined, types: () => [], type: '', draft: undefined },
);
const emit = defineEmits<{
  'update:open': [open: boolean];
  'update:type': [type: string];
  /** The transfer went out, or was parked to go out: whoever opened the sheet with a draft can let the old one go. */
  saved: [];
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
const { accounts, isLoaded } = useAccounts();
const currencies = useCurrencies();
const registry = useCurrencyRegistry();
const rates = useRates();
const { create, isPending: creating } = useCreateTransfer();
const { update, isPending: updating } = useUpdateTransfer();
/** The first try is saved with other values: `SavedBefore` asks what to do about it. */
const saved = shallowRef<SavedBeforeError>();
const hold = useWriteHold(() => props.open);
const busy = computed(() => hold.held.value || creating.value || updating.value);
const { remove } = useDeleteTransfer();

const from = ref('');
const to = ref('');
const sent = ref('');
const received = ref('');
const fee = ref('');
const occurredAt = ref(toLocalInput(new Date().toISOString()));
const note = ref('');
const showErrors = ref(false);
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
watch(
  () => props.open,
  (open) => {
    if (!open) return;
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
    showErrors.value = false;
  },
  { immediate: true },
);
/** The accounts can arrive after the sheet opened with a draft: only then is its fee known. */
watch(accounts, () => {
  const draft = props.draft;
  if (!props.open || props.transfer || !draft || fee.value !== '') return;
  if (from.value === draft.fromAccountId && to.value === draft.toAccountId)
    fee.value = lostOnTheWay(draft);
});

const active = computed(() => accounts.value.filter((a) => a.archivedAt === null));
const fromAcc = computed(() => accounts.value.find((a) => a.id === from.value));
const toAcc = computed(() => accounts.value.find((a) => a.id === to.value));
const scaleOf = (code: string | undefined) =>
  currencies.value.find((c) => c.code === code)?.scale ?? 2;
const cross = computed(() =>
  Boolean(fromAcc.value && toAcc.value && fromAcc.value.currency !== toAcc.value.currency),
);
const label = (a: (typeof accounts.value)[number]) =>
  t('transfers.option', {
    name: a.name,
    balance: amountsHidden()
      ? a.currency
      : formatMoney(
          a.balance ?? '0',
          a.currency,
          uiLocale.value,
          currencies.value.find((c) => c.code === a.currency),
        ),
  });
const fromOptions = computed(() => active.value.map((a) => ({ value: a.id, label: label(a) })));
const toOptions = computed(() =>
  active.value.filter((a) => a.id !== from.value).map((a) => ({ value: a.id, label: label(a) })),
);

const hint = computed(() => {
  if (
    amountsHidden() ||
    !cross.value ||
    !fromAcc.value ||
    !toAcc.value ||
    sent.value === '' ||
    !rates.table.value
  )
    return null;
  const fromCur = registry.value.get(fromAcc.value.currency);
  if (fromCur.isErr()) return null;
  return rates.table.value.convert(Money.of(sent.value, fromCur.value), toAcc.value.currency).match(
    (m) => formatOwnMoney(m, uiLocale.value),
    () => null,
  );
});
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
/* Deleted on another device meanwhile: the rest of what was typed is still good for another account. */
const isGone = (id: string) =>
  isLoaded.value && !props.transfer && id !== '' && !accounts.value.some((a) => a.id === id);
const secondaryInvalid = ref(false);
const canSubmit = computed(
  () =>
    Boolean(from.value) &&
    Boolean(to.value) &&
    !isGone(from.value) &&
    !isGone(to.value) &&
    from.value !== to.value &&
    sent.value !== '' &&
    !secondaryInvalid.value &&
    !dateUnfinished.value &&
    occurredAt.value !== '' &&
    (!cross.value || received.value !== ''),
);
/* Said on the field it is about, and only once the sheet is asked to send. */
const fromError = computed(() => {
  if (isGone(from.value)) return t('transfers.accountGone');
  return showErrors.value && !from.value ? t('transfers.fromRequired') : undefined;
});
const toError = computed(() => {
  if (isGone(to.value)) return t('transfers.accountGone');
  if (!showErrors.value) return undefined;
  if (!to.value) return t('transfers.toRequired');
  return to.value === from.value ? t('transfers.sameAccount') : undefined;
});

const dateError = computed(() =>
  showErrors.value && occurredAt.value === '' ? t('form.dateRequired') : undefined,
);

function amounts() {
  if (cross.value) return { amountSent: sent.value, amountReceived: received.value };
  // A PATCH without amountReceived preserves the old fee. Clearing it must
  // explicitly credit the entire amount, unlike the default on creation.
  if (fee.value === '' || fee.value === '0')
    return props.transfer
      ? { amountSent: sent.value, amountReceived: sent.value }
      : { amountSent: sent.value };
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
async function submit() {
  if (busy.value) return;
  if (!canSubmit.value) {
    showErrors.value = true;
    return;
  }
  const letGo = hold.take();
  if (!letGo) return;
  saved.value = undefined;
  const details = {
    ...(dateTouched.value
      ? { occurredAt: fromLocalInputKeeping(occurredAt.value, draftAt.value) }
      : {}),
    note: note.value.trim() || null,
  };
  try {
    // A transfer made or corrected with no network is parked on the device rather than lost,
    // so the sheet closes and says so instead of waiting for a connection.
    let parked = false;
    if (props.transfer) {
      const unchanged =
        sent.value === props.transfer.amountSent &&
        (cross.value
          ? received.value === props.transfer.amountReceived
          : fee.value === (props.transfer.fee ?? ''));
      const patch = unchanged ? details : { ...details, ...amounts() };
      parked = (await update(props.transfer.id, patch)) === 'parked';
    } else
      parked =
        (await create({
          fromAccountId: from.value,
          toAccountId: to.value,
          ...amounts(),
          ...details,
        })) === 'parked';
    emit('saved');
    emit('update:open', false);
    if (parked) toast(t('offline.saved'));
  } catch (e) {
    letGo();
    if (e instanceof SavedBeforeError) {
      saved.value = e;
      return;
    }
    toast(messageFor(e));
  }
}
async function del() {
  if (!props.transfer || !revealFirst()) return;
  try {
    const outcome = await remove(props.transfer.id);
    emit('update:open', false);
    if (outcome === 'parked') toast(t('offline.deleted'));
  } catch (e) {
    toast(messageFor(e));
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
    :title="props.transfer ? t('transfers.editTitle') : t('transfers.sheetTitle')"
    :amount="sent"
    :amount-label="t('transfers.sent')"
    :code="fromAcc?.currency ?? ''"
    :scale="scaleOf(fromAcc?.currency)"
    :locale="amountLocale"
    :types="props.types"
    :type="props.type"
    :type-label="t('quick.type')"
    :confirm-label="props.transfer ? t('transfers.update') : t('transfers.save')"
    :close-label="t('transfers.cancel')"
    :confirm-disabled="busy || secondaryInvalid"
    data-testid="transfer-form"
    @update:open="emit('update:open', $event)"
    @update:amount="sent = $event"
    @update:type="emit('update:type', $event)"
    @confirm="submit"
  >
    <!--
      Nothing to choose here: a transfer leaves the account in the account's own
      currency. A list of one reads as a choice that has not been made yet, so
      the currency is simply stated — and until a source account is picked there
      is nothing to state.
    -->
    <template #currency>
      <p
        v-if="fromAcc"
        data-testid="transfer-currency"
        class="text-muted-foreground flex min-h-11 items-center px-1 font-mono text-sm font-medium tracking-[0.06em] uppercase"
      >
        <span class="sr-only">{{ t('transfers.sentCurrency') }}: </span>
        {{ fromAcc.currency }}
      </p>
    </template>

    <template #fields>
      <SelectRow
        v-model="from"
        :label="t('transfers.from')"
        :options="fromOptions"
        :placeholder="t('transfers.pick')"
        :error="fromError"
        :disabled="Boolean(transfer)"
        data-testid="transfer-from"
      />
      <SelectRow
        v-model="to"
        :label="t('transfers.to')"
        :options="toOptions"
        :placeholder="t('transfers.pick')"
        :error="toError"
        :disabled="Boolean(transfer)"
        data-testid="transfer-to"
      />

      <MoneyRow
        v-if="cross"
        v-model="received"
        :label="`${t('transfers.received')} · ${toAcc?.currency}`"
        required
        :currency="toAcc?.currency"
        :scale="scaleOf(toAcc?.currency)"
        :locale="uiLocale"
        :invalid-text="t('money.checkAmount', { scale: scaleOf(toAcc?.currency) })"
        data-testid="transfer-received"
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
        @invalid-change="secondaryInvalid = $event"
      />

      <p v-if="hint" data-testid="transfer-hint" class="text-muted-foreground px-3 text-xs">
        {{ t('transfers.hint', { amount: hint }) }}
      </p>
      <p v-if="realised" class="text-muted-foreground px-3 text-xs">
        {{ t('transfers.rate', { from: fromAcc?.currency, to: toAcc?.currency, rate: realised }) }}
      </p>

      <InputRow
        v-model="occurredAt"
        :label="t('transfers.occurredAt')"
        type="datetime-local"
        :invalid-text="t('form.dateTimeUnfinished')"
        :error="dateError"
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
      data-testid="transfer-delete"
      @click="del"
    >
      {{ t('transfers.delete') }}
    </Button>

    <SavedBefore :failure="saved" :to="() => '/transfers'" @open="openSaved" @another="submit" />
  </QuickActionSheet>
</template>
