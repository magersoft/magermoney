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
 */
import { computed, reactive, ref, watch } from 'vue';
import { useI18n } from 'vue-i18n';
import { useRouter } from 'vue-router';
import {
  ACCOUNT_COLORWAYS,
  ACCOUNT_KINDS,
  CARD_TYPES,
  type AccountColorway,
} from '@magermoney/domain';
import {
  AccountColorPicker,
  amountsHidden,
  CountrySelect,
  FieldPair,
  InputRow,
  MoneyRow,
  SelectRow,
  SwitchRow,
  useToast,
  type AccountCardItem,
  type AmountLocale,
} from '@magermoney/ui';
import { AppCurrencySelect, useCurrencies } from '@/modules/currencies';
import { errorKeyFor } from '@/shared/api/error-messages';
import { useCountryOptions } from '@/shared/countries/options';
import { EntityForm, FormSection, useEdited, useFormCheck } from '@/shared/forms';
import { ACCOUNT_KIND_KEYS } from '../domain/labels';
import { accountReference, cardExpiry } from '../domain/account-card';
import { useDisplayCurrency } from '@/modules/rates';
import { ACCOUNTS_KEY, useAccounts } from '../application/use-accounts';
import { useCreateAccount, useUpdateAccount } from '../application/use-account-mutations';

const router = useRouter();
const { t, locale } = useI18n();
const { toast } = useToast();
const currencies = useCurrencies();
/* The report currencies first: the ones this person already thinks in. */
const { current: displayCurrency, options: reportingCurrencies } = useDisplayCurrency();
const countries = useCountryOptions();
const { accounts } = useAccounts();
const {
  id: editingId,
  record: existing,
  state,
  retry,
  retrying,
} = useEdited(ACCOUNTS_KEY, (id) => accounts.value.find((a) => a.id === id));
const { create, isPending: creating } = useCreateAccount();
const { update, isPending: updating } = useUpdateAccount();

const form = reactive({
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
  /* Null is a colour too: the one the account's currency gives it. */
  colorway: null as AccountColorway | null,
});
/** The field is the person's, or the edited account's, from the first time either sets it. */
const currencyPicked = ref(false);
watch(
  existing,
  (a) => {
    if (!a) return;
    currencyPicked.value = true;
    Object.assign(form, {
      name: a.name,
      bank: a.bank,
      country: a.country,
      currency: a.currency,
      kind: a.kind,
      isSpending: a.isSpending,
      cardType: a.cardType ?? 'debit',
      cardNetwork: a.cardNetwork ?? '',
      cardTier: a.cardTier ?? '',
      cardLast4: a.cardLast4 ?? '',
      cardExpires: a.cardExpires ?? '',
      note: a.note ?? '',
      colorway: a.colorway,
    });
  },
  { immediate: true },
);

/**
 * A new account opens in the currency the screens already report in; if that
 * one is not connected, the first of the list does. The currency list and the
 * profile behind the display currency arrive in either order, so the default
 * keeps following them until the field is claimed — by the account being
 * edited or by the person — and never after. The expense and income forms
 * follow the same rule.
 */
const defaultCurrency = computed(() => {
  const codes = currencies.value.map((c) => c.code);
  if (codes.length === 0) return '';
  return codes.includes(displayCurrency.value) ? displayCurrency.value : codes[0]!;
});
watch(
  defaultCurrency,
  (code) => {
    if (code !== '' && !currencyPicked.value) form.currency = code;
  },
  { immediate: true },
);

const scale = computed(() => currencies.value.find((c) => c.code === form.currency)?.scale ?? 2);
const currencyLocked = computed(
  () => existing.value?.balance !== null && existing.value !== undefined,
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
    network: isCardKind ? form.cardNetwork : null,
    last4: isCardKind ? form.cardLast4 : null,
    expires: isCardKind ? cardExpiry(form.cardExpires || null) : null,
    reference: isCardKind
      ? null
      : accountReference({ bank: form.bank.trim() || '—', country: form.country ?? '—' }),
  };
});

/** Each colour, in the language the app is in. The design system has no words of its own. */
const colorLabels = computed(() =>
  Object.fromEntries(ACCOUNT_COLORWAYS.map((c) => [c, t(`accounts.colorway.${c}`)])),
);

function pickCurrency(code: string) {
  form.currency = code;
  currencyPicked.value = true;
}
const kinds = computed(() =>
  ACCOUNT_KINDS.map((k) => ({ value: k, label: t(ACCOUNT_KIND_KEYS[k]) })),
);
const cardTypes = computed(() =>
  CARD_TYPES.map((c) => ({ value: c, label: t(`accounts.cardType.${c}`) })),
);

const openingInvalid = ref(false);
const { errors, check } = useFormCheck({
  name: () => (form.name.trim() === '' ? t('accounts.form.nameRequired') : undefined),
  bank: () => (form.bank.trim() === '' ? t('accounts.form.bankRequired') : undefined),
  country: () => (form.country ? undefined : t('accounts.form.countryRequired')),
  /* Only before the currency list has arrived: there is nothing to send yet. */
  currency: () => (form.currency === '' ? t('form.currencyRequired') : undefined),
  opening: () =>
    openingInvalid.value ? t('money.checkAmount', { scale: scale.value }) : undefined,
  cardLast4: () =>
    isCard.value && form.cardLast4 !== '' && !/^\d{4}$/.test(form.cardLast4)
      ? t('accounts.form.cardLast4Invalid')
      : undefined,
});
/** Why the server refused the last save. */
const failure = ref('');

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
        cardNetwork: form.cardNetwork || null,
        cardTier: form.cardTier || null,
        cardLast4: form.cardLast4 || null,
        cardExpires: form.cardExpires || null,
      }
    : {};
  return { ...base, ...card };
}

async function submit() {
  failure.value = '';
  if (!check()) return;
  try {
    if (editingId.value) {
      const full = payload();
      // The API refuses a currency change once the account has balances; the
      // form already knows that (`currencyLocked`), so it just omits the
      // field rather than round-tripping the rejection.
      const { currency, ...withoutCurrency } = full;
      void currency;
      const outcome = await update(editingId.value, currencyLocked.value ? withoutCurrency : full);
      // Kept on the device until there is a connection: the account shows it already.
      if (outcome === 'parked') toast(t('offline.saved'));
      await router.replace(`/accounts/${editingId.value}`);
    } else {
      const created = await create({
        ...payload(),
        ...(form.openingBalance ? { openingBalance: { amount: form.openingBalance } } : {}),
      });
      await router.replace(`/accounts/${created.id}`);
    }
  } catch (e) {
    failure.value = t(errorKeyFor(e, 'accounts.form.saveFailed'));
  }
}
</script>

<template>
  <EntityForm
    :title="editingId ? t('accounts.form.editTitle') : t('accounts.form.createTitle')"
    :submit-label="editingId ? t('accounts.form.save') : t('accounts.form.create')"
    :busy="busy"
    :error="failure"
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
          :allow-negative="isCard && form.cardType === 'credit'"
          :invalid-text="t('money.checkAmount', { scale })"
          :error="errors.opening"
          data-testid="form-opening"
          @invalid-change="openingInvalid = $event"
        />
        <AppCurrencySelect
          variant="pair"
          :model-value="form.currency"
          :label="t('accounts.form.currency')"
          :frequent="reportingCurrencies"
          :error="errors.currency"
          data-testid="form-currency"
          @update:model-value="pickCurrency"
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
        @update:model-value="pickCurrency"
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
        v-model="form.cardNetwork"
        :label="t('accounts.form.cardNetwork')"
        :optional="t('form.optional')"
        maxlength="40"
      />
      <InputRow
        v-model="form.cardTier"
        :label="t('accounts.form.cardTier')"
        :optional="t('form.optional')"
        maxlength="40"
      />
      <InputRow
        v-model="form.cardLast4"
        :label="t('accounts.form.cardLast4')"
        :optional="t('form.optional')"
        inputmode="numeric"
        maxlength="4"
        :error="errors.cardLast4"
        data-testid="form-card-last4"
      />
      <InputRow
        v-model="form.cardExpires"
        :label="t('accounts.form.cardExpires')"
        :optional="t('form.optional')"
        type="date"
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
        v-model="form.colorway"
        :account="preview"
        :locale="amountLocale"
        :label="t('accounts.form.color')"
        :color-labels="colorLabels"
        :default-label="t('accounts.colorway.default', { code: form.currency })"
        :hint="t('accounts.form.colorHint')"
        data-testid="form-colorway"
      />
    </FormSection>

    <!-- A note is free text and may hold a sum. -->
    <InputRow
      v-if="!amountsHidden()"
      v-model="form.note"
      :label="t('accounts.form.note')"
      :optional="t('form.optional')"
      multiline
      maxlength="4000"
      data-testid="form-note"
    />
  </EntityForm>
</template>
