<script setup lang="ts">
/**
 * Create or edit an account. The questions go from what it is to what is on it;
 * the card's details, its colour and the note come after. The card block
 * appears only for cards; the currency locks once the account has history (the
 * API refuses anyway, the form just says so first). What is on it now is asked
 * only when creating.
 *
 * Whether the account shows on Home is not here: it is the star on the
 * account's own screen. A switch buried in an editor would be a second way to
 * say the same thing, and the slower of the two.
 *
 * While amounts are hidden the note and the opening balance are out of sight,
 * and the form never sends what the person cannot see. An untouched note is
 * left out of the request, so a name or a colour is saved without a question;
 * one that was touched, or an opening balance, asks to show amounts first.
 *
 * `?unsaved=<id>` opens it on an edit the server refused (`UnsavedSheet`).
 */
import { computed, shallowRef, useTemplateRef, watch } from 'vue';
import { useI18n } from 'vue-i18n';
import { useRoute } from 'vue-router';
import { CARD_TEXT_MAX, FULL_CARD_NUMBER, type AccountDto } from '@magermoney/contracts';
import {
  ACCOUNT_COLORWAYS,
  ACCOUNT_KINDS,
  CARD_TYPES,
  Decimal,
  holdsCardNumber,
  maskCardNumber,
  mayGoNegative,
  type AccountColorway,
} from '@magermoney/domain';
import {
  AccountColorPicker,
  CountrySelect,
  FieldPair,
  InputRow,
  MoneyRow,
  NoteRow,
  SelectRow,
  SwitchRow,
  untilNextSheet,
  useToast,
  type AccountCardItem,
  type AmountLocale,
} from '@magermoney/ui';
import { AppCurrencySelect, useCurrencies } from '@/modules/currencies';
import { ApiError } from '@/shared/api/client';
import { errorKeyFor } from '@/shared/api/error-messages';
import { useCountryOptions } from '@/shared/countries/options';
import { EntityForm, FormSection, useDraft, useEdited, useFormCheck } from '@/shared/forms';
import { ACCOUNT_KIND_KEYS } from '../domain/labels';
import { bankColours } from '../domain/bank-colours';
import { accountReference } from '../domain/account-card';
import { useDisplayCurrency, useNewRecordCurrency } from '@/modules/rates';
import { ACCOUNTS_KEY, useAccounts } from '../application/use-accounts';
import { useCreateAccount, useUpdateAccount } from '../application/use-account-mutations';
import { useRefusedEdit } from '../application/use-refused-edit';

const { t, locale } = useI18n();
const route = useRoute();
const { toast } = useToast();
const currencies = useCurrencies();
/* The report currencies first: the ones this person already thinks in. */
const { options: reportingCurrencies } = useDisplayCurrency();
const countries = useCountryOptions();
const { accounts, isLoaded } = useAccounts();
const {
  id: editingId,
  record: existing,
  state,
  retry,
  retrying,
} = useEdited(ACCOUNTS_KEY, (id) => accounts.value.find((a) => a.id === id));
const { create, isPending: creating } = useCreateAccount();
const { update, isPending: updating } = useUpdateAccount();
const { edit: refusedEdit, letGo } = useRefusedEdit(() => route.query.unsaved, editingId);

const draft = useDraft(
  'account',
  {
    name: '',
    bank: '',
    country: null as string | null,
    currency: '',
    kind: 'bank_account' as (typeof ACCOUNT_KINDS)[number],
    isSpending: false,
    cardType: 'debit' as (typeof CARD_TYPES)[number],
    cardNetwork: '',
    cardTier: '',
    cardLast4: '',
    cardExpires: '',
    note: '',
    openingBalance: '',
    /* Null is a colour too: the one the bank gives it. */
    colorway: null as AccountColorway | null,
  },
  [['kind', 'cardType', 'cardNetwork', 'cardTier', 'cardLast4', 'cardExpires']],
);
const { form, invalid } = draft;
/** An account as the fields of the form. A whole card number saved before it was refused shows its last four digits. */
const fieldsOf = (a: AccountDto) => ({
  name: a.name,
  bank: a.bank,
  country: a.country,
  currency: a.currency,
  kind: a.kind,
  isSpending: a.isSpending,
  cardType: a.cardType ?? 'debit',
  cardNetwork: maskCardNumber(a.cardNetwork ?? ''),
  cardTier: maskCardNumber(a.cardTier ?? ''),
  cardLast4: a.cardLast4 ?? '',
  cardExpires: a.cardExpires ?? '',
  note: a.note ?? '',
  colorway: a.colorway,
});
draft.fillFrom(() => existing.value, fieldsOf);
/* A refused edit is the person's own and still unsaved, so it goes over the record as if typed. */
watch(
  () => existing.value && refusedEdit.value,
  (edit) => {
    if (!edit) return;
    const fields = fieldsOf({ ...existing.value!, ...edit });
    Object.assign(form, Object.fromEntries(Object.entries(fields).filter(([f]) => f in edit)));
  },
  { immediate: true },
);
useNewRecordCurrency({
  taken: () =>
    editingId.value !== null ||
    (form.currency !== '' && (draft.touched('currency') || draft.touched('openingBalance'))),
  put: (code) => draft.put({ currency: code }),
});

const scale = computed(() => currencies.value.find((c) => c.code === form.currency)?.scale ?? 2);
const currencyLocked = computed(
  () => existing.value?.balance !== null && existing.value !== undefined,
);
/* Settled from another device while the form is open: what was picked here is no answer now. */
watch(
  () => currencyLocked.value && draft.touched('currency'),
  (settled) => {
    if (settled) draft.release('currency');
  },
  { immediate: true },
);
const isCard = computed(() => form.kind === 'card');
const busy = computed(() => creating.value || updating.value);
const amountLocale = computed(() => locale.value as AmountLocale);

/*
 * The card being painted, built from the form rather than from what is saved:
 * the colour is picked on the real card, with the real balance and the real
 * furniture, so nothing about the result is left to imagine. A new account has
 * no balance yet and shows the opening one, which is the number it will open
 * with.
 */
const previewFill = computed(() => {
  const { bank, kind } = form;
  const current = existing.value;
  const firstBalance = current
    ? current.firstBalance
    : form.openingBalance
      ? { createdAt: new Date().toISOString(), amount: form.openingBalance }
      : null;
  const entry = { id: current?.id ?? 'preview', bank, kind, colorway: null, firstBalance };
  return bankColours([...accounts.value.filter((a) => a.id !== entry.id), entry]).bank(bank, kind);
});
const preview = computed<AccountCardItem>(() => {
  const isCardKind = form.kind === 'card';
  return {
    id: editingId.value ?? 'preview',
    name: form.name.trim() || t('accounts.form.namePlaceholder'),
    amount: existing.value?.balance ?? (form.openingBalance || '0'),
    code: form.currency,
    kind: currencies.value.find((c) => c.code === form.currency)?.kind ?? 'fiat',
    country: form.country,
    scale: scale.value,
    colorway: form.colorway,
    isCard: isCardKind,
    bankFill: previewFill.value,
    last4: isCardKind ? form.cardLast4.slice(-4) : null,

    reference: isCardKind
      ? null
      : accountReference({ bank: form.bank.trim() || '—', country: form.country ?? '—' }),
  };
});

/** Each colour, in the language the app is in. The design system has no words of its own. */
const colorLabels = computed(() =>
  Object.fromEntries(ACCOUNT_COLORWAYS.map((c) => [c, t(`accounts.colorway.${c}`)])),
);

const kinds = computed(() =>
  ACCOUNT_KINDS.map((k) => ({ value: k, label: t(ACCOUNT_KIND_KEYS[k]) })),
);
const cardTypes = computed(() =>
  CARD_TYPES.map((c) => ({ value: c, label: t(`accounts.cardType.${c}`) })),
);

/*
 * A card is known by its last four digits, and no field of it saves a whole
 * number. The field keeps what was typed or pasted and says at once why it will
 * not do: cut short, a number would lose its end and be saved as a stump of
 * itself. The network and the tier are names and may have digits in them; what
 * counts as a number there is the contract's own rule.
 */
const CARD_FIELDS = ['cardNetwork', 'cardTier', 'cardLast4'] as const;
type CardField = (typeof CARD_FIELDS)[number];
/** The field of the card the server would not take, until it is changed. */
const refusedCard = shallowRef<{
  field: CardField;
  reason: 'cardNumberRefused' | 'cardFieldRefused';
}>();
function typeCard(field: CardField, text: string) {
  form[field] = field === 'cardLast4' ? text.replace(/\D/g, '') : text;
  if (refusedCard.value?.field === field) refusedCard.value = undefined;
}
function cardProblem(field: CardField): string | undefined {
  if (!isCard.value) return undefined;
  const whole = field === 'cardLast4' ? form.cardLast4.length > 4 : holdsCardNumber(form[field]);
  if (whole) return t('accounts.form.cardNumberRefused');
  return refusedCard.value?.field === field
    ? t(`accounts.form.${refusedCard.value.reason}`)
    : undefined;
}

/**
 * Only a credit card may owe (CONTEXT.md). The field takes a minus for any kind and the
 * form refuses it with the reason: one typed for a credit card stays in the field when the
 * kind changes, and it must not be sent without a word.
 */
const owes = computed(() => mayGoNegative({ kind: form.kind, cardType: form.cardType }));
const { errors, check } = useFormCheck({
  name: () => (form.name.trim() === '' ? t('accounts.form.nameRequired') : undefined),
  bank: () => (form.bank.trim() === '' ? t('accounts.form.bankRequired') : undefined),
  country: () => (form.country ? undefined : t('accounts.form.countryRequired')),
  /* Only before the currency list has arrived: there is nothing to send yet. */
  currency: () => (form.currency === '' ? t('form.currencyRequired') : undefined),
  opening: () => {
    if (invalid.openingBalance) return t('money.checkAmount', { scale: scale.value });
    if (form.openingBalance === '' || owes.value) return undefined;
    return new Decimal(form.openingBalance).isNegative()
      ? t('accounts.form.openingNegative')
      : undefined;
  },
  cardNetwork: () => cardProblem('cardNetwork'),
  cardTier: () => cardProblem('cardTier'),
  cardLast4: () =>
    cardProblem('cardLast4') ??
    (isCard.value && form.cardLast4 !== '' && form.cardLast4.length !== 4
      ? t('accounts.form.cardLast4Invalid')
      : undefined),
  cardExpires: () => (invalid.cardExpires ? t('form.dateUnfinished') : undefined),
});
/** Why the server refused the last save. */
const failure = shallowRef<unknown>();
const screen = useTemplateRef('screen');
/** A refusal over one field of the card is said at that field, and leads to it. */
function atItsField(e: unknown): boolean {
  const field = e instanceof ApiError && CARD_FIELDS.find((f) => f === e.field);
  if (!field || !isCard.value) return false;
  refusedCard.value = {
    field,
    reason: e.code === FULL_CARD_NUMBER ? 'cardNumberRefused' : 'cardFieldRefused',
  };
  void screen.value?.toInvalid();
  return true;
}

/** Whether this save sends what is out of sight while amounts are hidden. */
const sendsHidden = computed(
  () => draft.touched('note') || form.openingBalance !== '' || invalid.openingBalance === true,
);
/**
 * Saved before the contract refused such text, and shown without the number in
 * it: as long as nobody changed it, it stays on the server as it is.
 */
const cardText = (field: 'cardNetwork' | 'cardTier') => {
  const kept = existing.value?.[field] ?? '';
  const refusable = holdsCardNumber(kept) || kept.trim().length > CARD_TEXT_MAX;
  return refusable && !draft.changed(field) ? {} : { [field]: form[field] || null };
};

function payload() {
  const base = {
    name: form.name,
    bank: form.bank,
    country: (form.country ?? '').toUpperCase(),
    currency: form.currency,
    kind: form.kind,
    isSpending: form.isSpending,
    note: form.note.trim() || null,
    colorway: form.colorway,
  };
  const card = isCard.value
    ? {
        cardType: form.cardType,
        ...cardText('cardNetwork'),
        ...cardText('cardTier'),
        cardLast4: form.cardLast4 || null,
        cardExpires: form.cardExpires || null,
      }
    : {};
  return { ...base, ...card };
}

async function submit() {
  failure.value = undefined;
  refusedCard.value = undefined;
  if (!check()) return;
  try {
    const id = editingId.value;
    if (id) {
      const outcome = await draft.sendTouched(payload(), (touched, seen) =>
        update(id, touched, seen),
      );
      // Kept on the device until there is a connection: the account shows it already.
      if (outcome === 'parked') untilNextSheet(toast(t('offline.saved')));
      letGo();
      await draft.leave(`/accounts/${id}`);
    } else {
      const created = await draft.send(() =>
        create({
          ...payload(),
          ...(form.openingBalance ? { openingBalance: { amount: form.openingBalance } } : {}),
        }),
      );
      await draft.leave(`/accounts/${created.id}`);
    }
  } catch (e) {
    if (!atItsField(e)) failure.value = e;
  }
}
</script>

<template>
  <EntityForm
    ref="screen"
    :title="editingId ? t('accounts.form.editTitle') : t('accounts.form.createTitle')"
    :submit-label="editingId ? t('accounts.form.save') : t('accounts.form.create')"
    :pending-label="t(editingId ? 'pending.saving' : 'pending.creating')"
    :draft="draft"
    :sends-hidden="sendsHidden"
    :kept-offline="editingId !== null"
    :busy="busy"
    :error="failure ? t(errorKeyFor(failure, 'accounts.form.saveFailed')) : undefined"
    :failure="failure"
    :saved-at="(id) => `/accounts/${id}/edit`"
    :state="state"
    :retrying="retrying"
    :problem="t('readState.account')"
    :missing="t('readState.accountNotFound')"
    data-testid="account-form"
    @submit="submit"
    @retry="retry"
  >
    <FormSection>
      <InputRow
        v-model="form.name"
        :label="t('accounts.form.name')"
        required
        maxlength="80"
        :error="errors.name"
        data-testid="form-name"
      />
      <InputRow
        v-model="form.bank"
        :label="t('accounts.form.bank')"
        required
        maxlength="80"
        :error="errors.bank"
        data-testid="form-bank"
      />
      <CountrySelect
        v-model="form.country"
        :options="countries"
        :label="t('accounts.form.country')"
        :placeholder="t('accounts.form.countryPlaceholder')"
        :search-placeholder="t('accounts.form.countrySearch')"
        :empty-label="t('accounts.form.countryEmpty')"
        :clear-label="t('accounts.form.countryClear')"
        :error="errors.country"
        data-testid="form-country"
      />
      <SelectRow
        v-model="form.kind"
        :label="t('accounts.form.kind')"
        :options="kinds"
        data-testid="form-kind"
      />
      <SelectRow
        v-if="isCard"
        v-model="form.cardType"
        :label="t('accounts.form.cardType')"
        :options="cardTypes"
        data-testid="form-card-type"
      />

      <FieldPair v-if="!editingId">
        <MoneyRow
          v-model="form.openingBalance"
          :label="t('accounts.form.openingBalance')"
          :optional="t('form.optional')"
          :currency="form.currency"
          :scale="scale"
          :locale="amountLocale"
          allow-negative
          :invalid-text="t('money.checkAmount', { scale })"
          :error="errors.opening"
          data-testid="form-opening"
          @invalid-change="invalid.openingBalance = $event"
        />
        <AppCurrencySelect
          variant="pair"
          :model-value="form.currency"
          :label="t('accounts.form.currency')"
          :frequent="reportingCurrencies"
          :error="errors.currency"
          data-testid="form-currency"
          @pick="form.currency = $event"
        />
      </FieldPair>
      <AppCurrencySelect
        v-else
        :model-value="form.currency"
        :label="t('accounts.form.currency')"
        :hint="currencyLocked ? t('accounts.form.currencyLocked') : undefined"
        :frequent="reportingCurrencies"
        :disabled="currencyLocked"
        :error="errors.currency"
        data-testid="form-currency"
        @pick="form.currency = $event"
      />

      <SwitchRow
        v-model="form.isSpending"
        :label="t('accounts.form.spending')"
        :hint="t('accounts.form.spendingHint')"
        data-testid="form-spending"
      />
    </FormSection>

    <FormSection v-if="isCard" :title="t('accounts.form.cardSection')">
      <InputRow
        :model-value="form.cardNetwork"
        :label="t('accounts.form.cardNetwork')"
        :optional="t('form.optional')"
        :maxlength="CARD_TEXT_MAX"
        :error="cardProblem('cardNetwork')"
        data-testid="form-card-network"
        @update:model-value="typeCard('cardNetwork', $event)"
      />
      <InputRow
        :model-value="form.cardTier"
        :label="t('accounts.form.cardTier')"
        :optional="t('form.optional')"
        :maxlength="CARD_TEXT_MAX"
        :error="cardProblem('cardTier')"
        data-testid="form-card-tier"
        @update:model-value="typeCard('cardTier', $event)"
      />
      <InputRow
        :model-value="form.cardLast4"
        :label="t('accounts.form.cardLast4')"
        :optional="t('form.optional')"
        inputmode="numeric"
        autocomplete="off"
        :error="cardProblem('cardLast4') ?? errors.cardLast4"
        data-testid="form-card-last4"
        @update:model-value="typeCard('cardLast4', $event)"
      />
      <InputRow
        v-model="form.cardExpires"
        :label="t('accounts.form.cardExpires')"
        :optional="t('form.optional')"
        type="date"
        :empty-text="t('form.dateEmpty')"
        :clear-label="t('form.dateClear')"
        :invalid-text="t('form.dateUnfinished')"
        :error="errors.cardExpires"
        data-testid="form-card-expires"
        @invalid-change="invalid.cardExpires = $event"
      />
    </FormSection>

    <!--
      The colour, picked on the card itself rather than from a row of swatches:
      the question is «which of these do I want this account to be», and the
      only honest way to ask it is to show the account in each.

      It sits after the card block so that a payment card is already wearing its
      scheme and its digits by the time you paint it.
    -->
    <FormSection :title="t('accounts.form.colorSection')">
      <AccountColorPicker
        v-if="isLoaded"
        v-model="form.colorway"
        :account="preview"
        :locale="amountLocale"
        :label="t('accounts.form.color')"
        :color-labels="colorLabels"
        :default-label="t('accounts.colorway.default')"
        :hint="t('accounts.form.colorHint')"
        data-testid="form-colorway"
      />
    </FormSection>

    <NoteRow
      v-model="form.note"
      :label="t('accounts.form.note')"
      :optional="t('form.optional')"
      multiline
      maxlength="4000"
      data-testid="form-note"
    />
  </EntityForm>
</template>
