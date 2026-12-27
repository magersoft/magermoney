<script setup lang="ts">
/**
 * Create or edit an account, in the row language of the reference (slide 13):
 * no bordered fields, every question a row on a surface, one dark button at the
 * bottom. The card block appears only for cards; the currency locks once the
 * account has history (the API refuses anyway, the form just says so first).
 * Opening balance only when creating.
 *
 * The choices are native `<select>`s rather than a rebuilt listbox. In a row
 * that is all a select has to be — the row carries the label and the height,
 * and the platform carries the keyboard, the wheel and the screen reader.
 *
 * While amounts are hidden the note and the opening balance are out of sight,
 * and the form never sends what the person cannot see. An untouched note is
 * left out of the request, so a name or a colour is saved without a question;
 * one that was changed, or an opening balance, asks to show amounts first.
 *
 * `?unsaved=<id>` opens it on an edit the server refused (`UnsavedSheet`).
 */
import { computed, nextTick, reactive, ref, useId, useTemplateRef, watch } from 'vue';
import { useI18n } from 'vue-i18n';
import { CARD_TEXT_MAX, FULL_CARD_NUMBER, type AccountDto } from '@magermoney/contracts';
import { Skeleton } from '@magermoney/ui';
import ReadProblem from '@/shared/layout/ReadProblem.vue';
import { hasReadProblem, useReadRegion } from '@/shared/query/screen-state';
import { useRoute, useRouter } from 'vue-router';
import {
  ACCOUNT_COLORWAYS,
  ACCOUNT_KINDS,
  CARD_TYPES,
  holdsCardNumber,
  maskCardNumber,
  type AccountColorway,
} from '@magermoney/domain';
import {
  AccountColorPicker,
  Button,
  CountrySelect,
  HiddenField,
  MoneyInput,
  revealFirst,
  useHiddenField,
  useToast,
  type AccountCardItem,
  type AmountLocale,
} from '@magermoney/ui';
import { AppCurrencySelect, useCurrencies } from '@/modules/currencies';
import { ApiError } from '@/shared/api/client';
import { errorKeyFor } from '@/shared/api/error-messages';
import { usePageAction, usePageTitle } from '@/shared/layout/page-bar';
import { useCountryOptions } from '@/shared/countries/options';
import type { DateLocale } from '@/shared/dates/format';
import { ACCOUNT_KIND_KEYS } from '../domain/labels';
import { accountReference, cardExpiry } from '../domain/account-card';
import { useDisplayCurrency } from '@/modules/rates';
import { ACCOUNTS_KEY, useAccount } from '../application/use-accounts';
import { useCreateAccount, useUpdateAccount } from '../application/use-account-mutations';
import { useRefusedEdit } from '../application/use-refused-edit';
import FormFieldRow from './FormFieldRow.vue';
import FormSwitchRow from './FormSwitchRow.vue';

const route = useRoute();
const router = useRouter();
const { t, locale } = useI18n();
const { toast } = useToast();
const currencies = useCurrencies();
/* The report currencies first: the ones this person already thinks in. */
const { current: displayCurrency, options: reportingCurrencies } = useDisplayCurrency();
const countries = useCountryOptions();
const { state, retry, retrying } = useReadRegion({ keys: () => [ACCOUNTS_KEY] });
const editingId = computed(() => (route.params.id ? String(route.params.id) : null));
const existing = useAccount(() => editingId.value ?? '');
const found = computed(() => editingId.value === null || existing.value !== undefined);
const { edit: refusedEdit, letGo } = useRefusedEdit(() => route.query.unsaved, editingId);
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
const saved = computed(() => existing.value && fieldsOf(existing.value));
watch(
  [existing, () => route.query.unsaved],
  ([a]) => {
    if (!a) return;
    currencyPicked.value = true;
    Object.assign(form, fieldsOf({ ...a, ...refusedEdit.value }));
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
/**
 * A plain computed rather than an inline `as 'ru' | 'en'` cast in the
 * template: the eslint-plugin-vue template parser misreads the union type's
 * `|` inside a bound attribute as a (deprecated) filter pipe.
 */
const uiLocale = computed(() => locale.value as DateLocale);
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
    network: isCardKind ? maskCardNumber(form.cardNetwork) : null,
    last4: isCardKind ? form.cardLast4.slice(-4) : null,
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

/* Every control in a row shares one look: no border of its own, the row's. */
const CONTROL =
  'w-full min-w-0 bg-transparent text-sm font-medium text-ink outline-none placeholder:font-normal placeholder:text-muted-foreground';

/*
 * The country is the one answer the browser cannot police for us: a combobox is
 * not an input with `required`, so the form says what is missing itself. It
 * only says it once asked to save — a field cannot be wrong before it is due.
 */
const countryMissing = ref(false);
const countryError = computed(() =>
  countryMissing.value && !form.country ? t('accounts.form.countryRequired') : undefined,
);
watch(
  () => form.country,
  (country) => country && (countryMissing.value = false),
);

const { hidden, focus: focusNote } = useHiddenField(useTemplateRef<HTMLElement>('noteField'));

/*
 * A card is known by its last four digits, and no field of it saves a whole
 * number. The field keeps what was typed or pasted and says why it will not do:
 * cut short, a number would lose its end and be saved as a stump of itself.
 * The network and the tier are names and may have digits in them; what counts
 * as a number there is the contract's own rule.
 */
const CARD_FIELDS = ['cardNetwork', 'cardTier', 'cardLast4'] as const;
type CardField = (typeof CARD_FIELDS)[number];
function typeCard(field: CardField, event: Event) {
  const input = event.target as HTMLInputElement;
  if (field === 'cardLast4') input.value = input.value.replace(/\D/g, '');
  form[field] = input.value;
  if (refusedByServer.value?.field === field) refusedByServer.value = undefined;
}
const isWhole = (field: CardField) =>
  field === 'cardLast4' ? form.cardLast4.length > 4 : holdsCardNumber(form[field]);

/** What the server would not take in one field of the card, until that field is changed. */
const refusedByServer = ref<{ field: CardField; key: string }>();
const refusalOf = (field: CardField): string | undefined => {
  if (isWhole(field)) return 'accounts.form.cardNumberRefused';
  return refusedByServer.value?.field === field ? refusedByServer.value.key : undefined;
};
const refusedId = useId();
const refusal = (field: CardField) =>
  refusalOf(field)
    ? { 'aria-invalid': true, 'aria-describedby': `${refusedId}-${field}` }
    : undefined;

const formElement = useTemplateRef<HTMLFormElement>('formElement');
const toRefused = () =>
  void nextTick(() => formElement.value?.querySelector<HTMLElement>('[aria-invalid]')?.focus());
/** A refusal over one field of the card is said at that field, and leads to it. */
function atItsField(e: unknown): boolean {
  const field = e instanceof ApiError && CARD_FIELDS.find((f) => f === e.field);
  if (!field) return false;
  refusedByServer.value = {
    field,
    key: `accounts.form.${e.code === FULL_CARD_NUMBER ? 'cardNumberRefused' : 'cardFieldRefused'}`,
  };
  toRefused();
  return true;
}

const noteChanged = computed(() => form.note.trim() !== (saved.value?.note ?? '').trim());
/** Text that is as it was saved is not sent: it may be older than what the contract takes now. */
const cardText = (field: 'cardNetwork' | 'cardTier') =>
  saved.value && form[field] === saved.value[field] ? {} : { [field]: form[field] || null };

function payload() {
  const base = {
    name: form.name,
    bank: form.bank,
    country: (form.country ?? '').toUpperCase(),
    currency: form.currency,
    kind: form.kind,
    isSpending: form.isSpending,
    ...(hidden.value ? {} : { note: form.note.trim() || null }),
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
/*
 * What the browser's own `required` would refuse, asked a step earlier so the
 * bar's button can show it. It is a floor, not the whole contract — the form
 * still submits through `submit`, which is what actually reports a missing
 * country and what the Enter key reaches.
 */
const openingInvalid = ref(false);
const complete = computed(
  () =>
    form.name.trim() !== '' &&
    form.bank.trim() !== '' &&
    Boolean(form.country) &&
    form.currency !== '' &&
    (hidden.value || !openingInvalid.value),
);

const submitLabel = computed(() =>
  editingId.value ? t('accounts.form.save') : t('accounts.form.create'),
);
const title = computed(() =>
  editingId.value ? t('accounts.form.editTitle') : t('accounts.form.createTitle'),
);

usePageTitle(() => title.value);

/*
 * The same action, in the bar and at the foot of the form. A form you have
 * scrolled to the bottom of should not make you go back up to save it, and one
 * you have only glanced at should not make you scroll down — so both exist and
 * both are the one `submit`.
 */
usePageAction(() =>
  found.value
    ? {
        label: submitLabel.value,
        onSelect: () => void submit(),
        disabled: !complete.value,
        pending: busy.value,
        testid: 'account-form-action',
      }
    : null,
);

async function submit() {
  if (isCard.value && CARD_FIELDS.some(isWhole)) return toRefused();
  const unseen = noteChanged.value || form.openingBalance !== '' || openingInvalid.value;
  if (unseen && !revealFirst()) return;
  if (!form.country) {
    countryMissing.value = true;
    return;
  }
  /* Only before the currency list has arrived: there is nothing to send yet. */
  if (form.currency === '' || openingInvalid.value) return;
  refusedByServer.value = undefined;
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
      letGo();
      await router.replace(`/accounts/${editingId.value}`);
    } else {
      const created = await create({
        ...payload(),
        ...(form.openingBalance ? { openingBalance: { amount: form.openingBalance } } : {}),
      });
      await router.replace(`/accounts/${created.id}`);
    }
  } catch (e) {
    if (!atItsField(e)) toast(() => t(errorKeyFor(e, 'accounts.form.saveFailed')));
  }
}
</script>

<template>
  <ReadProblem
    v-if="editingId && hasReadProblem(state)"
    :state="state"
    :title="t('readState.account')"
    :pending="retrying"
    @retry="retry"
  />
  <Skeleton v-else-if="editingId && state === 'loading'" class="h-64 w-full rounded-xl" />
  <p v-else-if="!found" class="mt-10 text-center text-sm text-muted-foreground">
    {{ t('readState.accountNotFound') }}
  </p>
  <form
    v-else
    ref="formElement"
    class="flex flex-col gap-6 pb-8"
    data-testid="account-form"
    @submit.prevent="submit"
  >
    <!--
      The bar says this on a phone, so the screen does not say it twice. A wide
      window's bar carries the tab links instead, and the heading comes back —
      it stays in the document either way, for whoever is listening rather than
      looking.
    -->
    <h1 class="sr-only text-2xl font-semibold tracking-[-0.01em] md:not-sr-only">
      {{ title }}
    </h1>

    <div class="flex flex-col gap-2">
      <FormFieldRow :label="t('accounts.form.name')">
        <input v-model="form.name" required data-testid="form-name" :class="CONTROL" />
      </FormFieldRow>
      <FormFieldRow :label="t('accounts.form.bank')">
        <input v-model="form.bank" required data-testid="form-bank" :class="CONTROL" />
      </FormFieldRow>
      <CountrySelect
        v-model="form.country"
        :options="countries"
        :label="t('accounts.form.country')"
        :placeholder="t('accounts.form.countryPlaceholder')"
        :search-placeholder="t('accounts.form.countrySearch')"
        :empty-label="t('accounts.form.countryEmpty')"
        :clear-label="t('accounts.form.countryClear')"
        :error="countryError"
        data-testid="form-country"
      />
      <AppCurrencySelect
        :model-value="form.currency"
        :label="t('accounts.form.currency')"
        :hint="currencyLocked ? t('accounts.form.currencyLocked') : undefined"
        :frequent="reportingCurrencies"
        :disabled="currencyLocked"
        data-testid="form-currency"
        @update:model-value="
          form.currency = $event;
          currencyPicked = true;
        "
      />
      <FormFieldRow :label="t('accounts.form.kind')">
        <select v-model="form.kind" data-testid="form-kind" :class="CONTROL">
          <option v-for="k in ACCOUNT_KINDS" :key="k" :value="k">
            {{ t(ACCOUNT_KIND_KEYS[k]) }}
          </option>
        </select>
      </FormFieldRow>

      <!--
        Whether the account shows on Home is not here: it is the star on the
        account's own screen. A switch buried in an editor would be a second
        way to say the same thing, and the slower of the two.
      -->
      <FormSwitchRow
        v-model="form.isSpending"
        :label="t('accounts.form.spending')"
        testid="form-spending"
      />
    </div>

    <fieldset v-if="isCard" class="flex flex-col gap-2">
      <legend class="mb-2 font-mono text-xs uppercase tracking-[0.08em] text-muted-foreground">
        {{ t('accounts.form.cardSection') }}
      </legend>
      <FormFieldRow :label="t('accounts.form.cardType')">
        <select v-model="form.cardType" data-testid="form-card-type" :class="CONTROL">
          <option v-for="ct in CARD_TYPES" :key="ct" :value="ct">
            {{ t(`accounts.cardType.${ct}`) }}
          </option>
        </select>
      </FormFieldRow>
      <FormFieldRow :label="t('accounts.form.cardNetwork')">
        <input
          :value="form.cardNetwork"
          v-bind="refusal('cardNetwork')"
          :maxlength="CARD_TEXT_MAX"
          data-testid="form-card-network"
          :class="CONTROL"
          @input="typeCard('cardNetwork', $event)"
        />
      </FormFieldRow>
      <p
        v-if="refusalOf('cardNetwork')"
        :id="`${refusedId}-cardNetwork`"
        role="alert"
        class="text-negative px-3 text-xs"
      >
        {{ t(refusalOf('cardNetwork')!) }}
      </p>
      <FormFieldRow :label="t('accounts.form.cardTier')">
        <input
          :value="form.cardTier"
          v-bind="refusal('cardTier')"
          :maxlength="CARD_TEXT_MAX"
          data-testid="form-card-tier"
          :class="CONTROL"
          @input="typeCard('cardTier', $event)"
        />
      </FormFieldRow>
      <p
        v-if="refusalOf('cardTier')"
        :id="`${refusedId}-cardTier`"
        role="alert"
        class="text-negative px-3 text-xs"
      >
        {{ t(refusalOf('cardTier')!) }}
      </p>
      <FormFieldRow :label="t('accounts.form.cardLast4')">
        <input
          :value="form.cardLast4"
          v-bind="refusal('cardLast4')"
          inputmode="numeric"
          autocomplete="off"
          pattern="\d{4}"
          data-testid="form-card-last4"
          :class="CONTROL"
          @input="typeCard('cardLast4', $event)"
        />
      </FormFieldRow>
      <p
        v-if="refusalOf('cardLast4')"
        :id="`${refusedId}-cardLast4`"
        role="alert"
        class="text-negative px-3 text-xs"
      >
        {{ t(refusalOf('cardLast4')!) }}
      </p>
      <FormFieldRow :label="t('accounts.form.cardExpires')">
        <input v-model="form.cardExpires" type="date" :class="CONTROL" />
      </FormFieldRow>
    </fieldset>

    <!--
      The colour, picked on the card itself rather than from a row of swatches:
      the question is «which of these do I want this account to be», and the
      only honest way to ask it is to show the account in each.

      It sits after the card block so that a payment card is already wearing its
      scheme and its digits by the time you paint it.
    -->
    <fieldset class="flex flex-col gap-2">
      <legend class="text-muted-foreground mb-2 font-mono text-xs tracking-[0.08em] uppercase">
        {{ t('accounts.form.colorSection') }}
      </legend>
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
    </fieldset>

    <div class="flex flex-col gap-2">
      <FormFieldRow :label="t('accounts.form.note')" class="items-start">
        <HiddenField v-if="hidden" ref="noteField" :class="CONTROL" :on-revealed="focusNote" />
        <textarea
          v-else
          ref="noteField"
          v-model="form.note"
          rows="2"
          :class="[CONTROL, 'resize-none']"
        />
      </FormFieldRow>

      <FormFieldRow
        v-if="!editingId"
        :label="
          form.currency
            ? `${t('accounts.form.openingBalance')} · ${form.currency}`
            : t('accounts.form.openingBalance')
        "
      >
        <MoneyInput
          v-model="form.openingBalance"
          :currency="form.currency"
          :scale="scale"
          :locale="uiLocale"
          :allow-negative="isCard && form.cardType === 'credit'"
          data-testid="form-opening"
          class="h-auto rounded-none border-0 bg-transparent px-0 py-0 text-sm font-medium shadow-none focus-visible:ring-0"
          @invalid-change="openingInvalid = $event"
        />
      </FormFieldRow>
    </div>

    <!-- The reference's finishing button: full width, 48px, its own weight. -->
    <Button
      type="submit"
      size="lg"
      class="h-12 w-full rounded-xl text-base"
      :disabled="busy || (!hidden && openingInvalid)"
      data-testid="form-submit"
    >
      {{ submitLabel }}
    </Button>
  </form>
</template>
