<script setup lang="ts">
/**
 * Money that arrived. The source decides the currency; an Account is optional,
 * and when its currency differs the person types what actually reached it — the
 * app never converts a balance by itself (ADR 0002). The day's rate is a hint,
 * the realised rate is derived once both numbers are in.
 *
 * It is written far more often than a source is set up, so it is one of the
 * kinds of operation the "+" offers, on the same quick-action sheet as its
 * neighbours: the amount first, the source's currency beside it, the rest rows.
 *
 * While amounts are hidden the accounts are told by name and currency, nothing
 * worked out from the amounts is there, and the folded fields do not open by
 * themselves: that would say one of them is filled in.
 */
import { computed, nextTick, ref, shallowRef, useTemplateRef, watch } from 'vue';
import { useI18n } from 'vue-i18n';
import { formatRate } from '@/shared/money/format';
import { Motion } from 'motion-v';
import type { CreateInflowInput, IncomeSourceDto, InflowDto } from '@magermoney/contracts';
import { Decimal, Money, deriveInflowCredit, type Currency } from '@magermoney/domain';
import {
  Button,
  fade,
  InputRow,
  MoneyRow,
  NoteRow,
  QuickActionSheet,
  SelectRow,
  amountsHidden,
  revealFirst,
  useSheetStart,
  useToast,
  type AmountLocale,
  type SegmentedOption,
} from '@magermoney/ui';
import { useAccountMoney, useAccounts } from '@/modules/accounts';
import { AppCurrencySelect, useCurrencies, useCurrencyRegistry } from '@/modules/currencies';
import { todayIso, useDisplayCurrency, useNewRecordCurrency, useRates } from '@/modules/rates';
import { useOnline } from '@/shared/api/online';
import { errorKeyFor } from '@/shared/api/error-messages';
import { SavedBeforeError } from '@/shared/api/idempotency';
import type { DateLocale } from '@/shared/dates/format';
import { SavedBefore, useFormCheck, useWriteHold } from '@/shared/forms';
import { useIncomeSources } from '../application/use-income-sources';
import {
  useCreateIncomeSource,
  useUpdateIncomeSource,
} from '../application/use-income-source-mutations';
import {
  useCreateInflow,
  useDeleteInflow,
  useUpdateInflow,
} from '../application/use-inflow-mutations';

const props = withDefaults(
  defineProps<{
    open: boolean;
    sourceId?: string;
    inflow?: InflowDto;
    types?: readonly SegmentedOption[];
    type?: string;
    /**
     * What an inflow the server refused held, to put right and send again as a
     * new one (the list of unsaved writes). It says itself where the money went,
     * so the source's usual account is not put in its place, and a date it
     * carried is sent again unless the person changes it.
     */
    draft?: CreateInflowInput;
  }>(),
  { sourceId: undefined, inflow: undefined, types: () => [], type: '', draft: undefined },
);
const emit = defineEmits<{
  'update:open': [open: boolean];
  'update:type': [type: string];
  /** The inflow went out, or was parked to go out: whoever opened the sheet with a draft can let the old one go. */
  saved: [];
}>();

const NEW_SOURCE = '__new__';
const NO_ACCOUNT = '';
const { t, locale } = useI18n();
const uiLocale = computed(() => locale.value as DateLocale);
const amountLocale = computed(() => locale.value as AmountLocale);
const { toast } = useToast();
const online = useOnline();
const { dtos: sources } = useIncomeSources();
const { accounts, isLoaded: accountsLoaded } = useAccounts();
const currencies = useCurrencies();
const { options: reportingCurrencies } = useDisplayCurrency();
const registry = useCurrencyRegistry();
const rates = useRates();
const { create, fresh, isPending: creating } = useCreateInflow();
const { update, isPending: updating } = useUpdateInflow();
const { remove } = useDeleteInflow();
const {
  create: createSource,
  fresh: freshSource,
  isPending: creatingSource,
} = useCreateIncomeSource();
const { update: updateSource, isPending: updatingSource } = useUpdateIncomeSource();

const source = ref('');
const newName = ref('');
/** The currency of a new source. */
const newCurrency = ref('');
const currencyPicked = ref(false);
const amount = ref('');
const amountTyped = ref(false);
useNewRecordCurrency({
  taken: () =>
    !props.open || (newCurrency.value !== '' && (currencyPicked.value || amountTyped.value)),
  put: (code) => (newCurrency.value = code),
});
const receivedOn = ref(todayIso());
/** The server's "today" is the truth for an untouched date; the field's default is only what the person sees. */
const dateTouched = ref(false);
const dateUnfinished = ref(false);
const amountInvalid = ref(false);
const creditInvalid = ref(false);
const rateInvalid = ref(false);
/** Nothing is marked before the press, and the press marks everything that is wrong (Q-6). */
const { errors, check, forget } = useFormCheck({
  amount: () => {
    if (amountInvalid.value) return t('money.checkAmount', { scale: scaleOf(currencyCode.value) });
    if (amount.value === '') return t('form.amountRequired');
    return new Decimal(amount.value).gt(0) ? undefined : t('form.amountPositive');
  },
  currency: () => (currencyCode.value === '' ? t('form.currencyRequired') : undefined),
  newName: () =>
    isNew.value && newName.value.trim() === '' ? t('inflows.newNameRequired') : undefined,
  date: () => {
    if (dateUnfinished.value) return t('form.dateUnfinished');
    return receivedOn.value === '' ? t('form.dateRequired') : undefined;
  },
  credited: () => {
    if (!cross.value) return undefined;
    if (creditInvalid.value)
      return t('money.checkAmount', { scale: scaleOf(account.value?.currency) });
    if (credited.value === '') return t('inflows.creditedRequired');
    return new Decimal(credited.value).gt(0) ? undefined : t('form.amountPositive');
  },
  account: () => lost.value,
  rate: () => (rateInvalid.value ? t('money.checkAmount', { scale: 10 }) : undefined),
});
const accountId = ref(NO_ACCOUNT);
const credited = ref('');
const usdRate = ref('');
/** What the person did with the folded fields; until then they are open if one of them holds something. */
const toggled = ref<boolean>();
const filled = ref(false);
const more = computed(() => toggled.value ?? (filled.value && !amountsHidden()));
const moreFields = useTemplateRef<HTMLElement>('moreFields');
/* Someone is in there: folding the fields would drop the focus on the sheet. */
watch(amountsHidden, (hidden) => {
  if (hidden && moreFields.value?.contains(document.activeElement)) toggled.value = true;
});
const note = ref('');

const today = todayIso();
const currentSources = computed(() =>
  sources.value.filter(
    (s) => s.activeTo === null || s.activeTo >= today || s.id === props.inflow?.incomeSourceId,
  ),
);
const activeAccounts = computed(() =>
  accounts.value.filter((a) => a.archivedAt === null || a.id === props.inflow?.accountId),
);
const chosenSource = computed(() => sources.value.find((s) => s.id === source.value));
const sourceOptions = computed(() => [
  ...currentSources.value.map((s) => ({ value: s.id, label: `${s.name} · ${s.currency}` })),
  ...(props.inflow ? [] : [{ value: NEW_SOURCE, label: t('inflows.newSource') }]),
]);
const { money, needsCode } = useAccountMoney();
const accountOptions = computed(() => [
  { value: NO_ACCOUNT, label: t('inflows.noAccount') },
  ...activeAccounts.value.map((a) => ({
    value: a.id,
    label: `${a.name} · ${amountsHidden() ? a.currency : money(a.balance ?? '0', a.currency)}`,
  })),
]);

/**
 * True for the tick in which `reset()` fills the fields, so the guard below
 * does not mistake a prefill for the person changing their mind.
 */
let priming = false;

function typeAmount(value: string) {
  amount.value = value;
  amountTyped.value = true;
}

function pickDate(value: string) {
  receivedOn.value = value;
  dateTouched.value = true;
}

/** A draft read as the fields an inflow fills; what it left out is left empty, not defaulted. */
function fromDraft(d: CreateInflowInput) {
  return {
    incomeSourceId: d.incomeSourceId,
    amount: d.amount,
    receivedOn: d.receivedOn,
    accountId: d.accountId ?? null,
    creditedAmount: d.creditedAmount ?? null,
    realisedRateToUsd: d.realisedRateToUsd ?? null,
    note: d.note ?? null,
  };
}

/** Where the source's money usually goes, while that account is still in use. */
function usualAccount(from: IncomeSourceDto | undefined): string {
  const id = from?.defaultAccountId ?? NO_ACCOUNT;
  const inUse = accounts.value.some((a) => a.id === id && a.archivedAt === null);
  return inUse || !accountsLoaded.value ? id : NO_ACCOUNT;
}

function reset() {
  priming = true;
  void nextTick(() => (priming = false));
  const i = props.inflow ?? (props.draft ? fromDraft(props.draft) : undefined);
  source.value = i?.incomeSourceId ?? props.sourceId ?? currentSources.value[0]?.id ?? NEW_SOURCE;
  newName.value = '';
  amount.value = i?.amount ?? '';
  amountTyped.value = false;
  receivedOn.value = i?.receivedOn ?? todayIso();
  dateTouched.value = !props.inflow && props.draft?.receivedOn !== undefined;
  accountId.value = i ? (i.accountId ?? NO_ACCOUNT) : usualAccount(chosenSource.value);
  credited.value = i?.creditedAmount ?? '';
  usdRate.value = i?.realisedRateToUsd ?? '';
  toggled.value = undefined;
  filled.value = Boolean(i?.realisedRateToUsd || i?.note);
  note.value = i?.note ?? '';
}
/** The source this receipt has already made: a repeat after the receipt failed must not make another. */
let made: { id: string; name: string; currency: string } | undefined;
useSheetStart(
  () => props.open,
  () => {
    currencyPicked.value = false;
    made = undefined;
    fresh();
    freshSource();
    forget();
    reset();
  },
);
/** The sheet can open before the lists arrive; the defaults are re-read once, as long as nothing was typed. */
watch([sources, accounts], () => {
  if (props.open && amount.value === '' && !props.inflow) reset();
});
/** Choosing another source moves the account to that source's usual one. */
watch(source, (id, before) => {
  if (!before || props.inflow) return;
  accountId.value = usualAccount(sources.value.find((s) => s.id === id));
});

const isNew = computed(() => source.value === NEW_SOURCE);
const currencyCode = computed(() =>
  isNew.value ? newCurrency.value : (props.inflow?.currency ?? chosenSource.value?.currency ?? ''),
);
const account = computed(() => accounts.value.find((a) => a.id === accountId.value));
/**
 * Deleted or archived on another device meanwhile. A new inflow would go out
 * with no account, or to one that is out of use, and say nothing of it.
 */
const lost = computed(() => {
  if (props.inflow || accountId.value === NO_ACCOUNT || !accountsLoaded.value) return undefined;
  if (!account.value) return t('inflows.accountGone');
  return account.value.archivedAt === null ? undefined : t('inflows.accountArchived');
});
/**
 * A credited amount is typed in one account's currency, for one source's
 * currency. Changing either would otherwise send a number typed for euros as
 * pounds, so the field is emptied and Save waits for it to be typed again.
 */
watch([accountId, currencyCode], ([account, code], [accountBefore, codeBefore]) => {
  if (priming) return;
  // The draft's source only became known — the list arrived after the sheet
  // opened — its currency did not change: nothing typed was for another one.
  const draftSource = !props.inflow && source.value === props.draft?.incomeSourceId;
  if (draftSource && account === accountBefore && codeBefore === '' && code !== '') return;
  credited.value = '';
});

const cross = computed(() =>
  Boolean(account.value && account.value.currency !== currencyCode.value),
);
const scaleOf = (code: string | undefined) =>
  currencies.value.find((c) => c.code === code)?.scale ?? 2;
const currencyOf = (code: string): Currency =>
  registry.value.get(code).unwrapOr({ code, kind: 'fiat', scale: scaleOf(code) });

const hint = computed(() => {
  if (
    amountsHidden() ||
    !cross.value ||
    !account.value ||
    amount.value === '' ||
    !rates.table.value
  )
    return null;
  return rates.table.value
    .convert(Money.of(amount.value, currencyOf(currencyCode.value)), account.value.currency)
    .match(
      (m) => money(m.toString(), m.currency.code),
      () => null,
    );
});
const realised = computed(() => {
  if (amountsHidden() || !cross.value || !account.value) return null;
  if (amount.value === '' || credited.value === '') return null;
  const accountCurrency = currencyOf(account.value.currency);
  return deriveInflowCredit({
    amount: Money.of(amount.value, currencyOf(currencyCode.value)),
    accountCurrency,
    creditedAmount: Money.of(credited.value, accountCurrency),
  }).match(
    (d) => (d.realisedRate ? formatRate(d.realisedRate, uiLocale.value, true) : null),
    () => null,
  );
});
/** The first try is saved with other values: `SavedBefore` asks what to do about it. */
const saved = shallowRef<SavedBeforeError>();
const hold = useWriteHold(() => props.open);
const busy = computed(
  () =>
    hold.held.value ||
    creating.value ||
    updating.value ||
    creatingSource.value ||
    updatingSource.value,
);
async function resolveSourceId(): Promise<string> {
  if (!isNew.value) return source.value;
  // A source born from a receipt expects nothing: no gross, no schedule. It is
  // irregular until the person says otherwise, and it starts the day the money came.
  const name = newName.value.trim();
  const currency = newCurrency.value;
  if (made?.name === name && made.currency === currency) return made.id;
  /* Named as one that is there, it is that one: a new one beside it would be made by a repeat alone. */
  const listed = currentSources.value.find(
    (s) => s.name.toLowerCase() === name.toLowerCase() && s.currency === currency,
  );
  const id = listed?.id ?? (await makeSource(name, currency));
  made = { id, name, currency };
  return id;
}
/**
 * The answer about the source may be lost as well, and the name changed since.
 * The person writes one receipt from one source, so the one that was saved
 * becomes what is typed now. There is nothing to ask: the receipt is not
 * written yet, and nothing of it is lost.
 */
async function makeSource(name: string, currency: string): Promise<string> {
  const typed = { name, currency, activeFrom: receivedOn.value };
  const create = () =>
    createSource({
      ...typed,
      grossAmount: '0',
      taxRate: '0',
      commissionRate: '0',
      payDays: [],
      isPrimary: false,
    });
  try {
    return (await create()).id;
  } catch (e) {
    if (!(e instanceof SavedBeforeError)) throw e;
    /* An older server does not say which one it is. */
    if (e.saved && !e.same) await updateSource(e.saved.id, typed);
    e.settle();
    return e.saved?.id ?? (await create()).id;
  }
}

async function submit() {
  if (busy.value) return;
  if (!check()) {
    /* What is wrong may be folded away. */
    if (errors.rate) toggled.value = true;
    return;
  }
  const letGo = hold.take();
  if (!letGo) return;
  saved.value = undefined;
  try {
    const credit = account.value
      ? { accountId: account.value.id, ...(cross.value ? { creditedAmount: credited.value } : {}) }
      : {};
    const rate = usdRate.value === '' ? {} : { realisedRateToUsd: usdRate.value };
    const noteValue = note.value.trim() || null;
    // A write made with no network is parked on the device rather than lost, so
    // the sheet closes and says so instead of waiting for a connection.
    let parked = false;
    if (props.inflow) {
      const before = props.inflow.accountId;
      // Amount and credit must travel together when either one changes.
      const moneyChanged =
        amount.value !== props.inflow.amount ||
        (accountId.value || null) !== before ||
        (cross.value && credited.value !== props.inflow.creditedAmount);
      const realisedRateToUsd = usdRate.value || null;
      parked =
        (await update(
          props.inflow.id,
          {
            ...(moneyChanged
              ? { amount: amount.value, ...(account.value ? credit : { accountId: null }) }
              : {}),
            ...(dateTouched.value ? { receivedOn: receivedOn.value } : {}),
            ...(realisedRateToUsd === props.inflow.realisedRateToUsd ? {} : { realisedRateToUsd }),
            note: noteValue,
          },
          [before, account.value?.id].filter((x): x is string => Boolean(x)),
        )) === 'parked';
    } else {
      const incomeSourceId = await resolveSourceId();
      parked =
        (await create({
          incomeSourceId,
          amount: amount.value,
          ...(dateTouched.value ? { receivedOn: receivedOn.value } : {}),
          ...credit,
          ...rate,
          note: noteValue,
        })) === 'parked';
    }
    hold.done();
    emit('saved');
    emit('update:open', false);
    if (parked) toast(t('offline.saved'));
  } catch (e) {
    letGo();
    if (e instanceof SavedBeforeError) {
      saved.value = e;
      return;
    }
    hold.told(toast(() => t(errorKeyFor(e, 'inflows.failed'))));
  }
}

async function del() {
  if (!props.inflow || !revealFirst()) return;
  try {
    const outcome = await remove(
      props.inflow.id,
      props.inflow.accountId ? [props.inflow.accountId] : [],
    );
    emit('update:open', false);
    if (outcome === 'parked') toast(t('offline.deleted'));
  } catch (e) {
    toast(() => t(errorKeyFor(e, 'inflows.failed')));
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
    :title="inflow ? t('inflows.editTitle') : t('inflows.title')"
    :amount="amount"
    :amount-label="t('inflows.amount')"
    :amount-error="errors.amount ?? errors.currency"
    :amount-invalid-text="t('money.checkAmount', { scale: scaleOf(currencyCode) })"
    :code="currencyCode"
    :show-code="needsCode(currencyCode)"
    :scale="scaleOf(currencyCode)"
    :locale="amountLocale"
    :types="props.types"
    :type="props.type"
    :type-label="t('quick.type')"
    :confirm-label="inflow ? t('inflows.update') : t('inflows.save')"
    :close-label="t('inflows.close')"
    :busy="busy"
    :held-by="isNew && !online ? t('inflows.newSourceOffline') : undefined"
    data-testid="inflow-form"
    @update:open="emit('update:open', $event)"
    @update:amount="typeAmount"
    @update:type="emit('update:type', $event)"
    @amount-invalid-change="amountInvalid = $event"
    @confirm="submit"
  >
    <!-- A new source is typed here, so its currency is chosen here; an existing one already has it. -->
    <template v-if="isNew" #currency>
      <AppCurrencySelect
        v-model="newCurrency"
        variant="compact"
        :label="t('inflows.newCurrency')"
        :frequent="reportingCurrencies"
        :error="errors.currency"
        data-testid="inflow-new-currency"
        @pick="currencyPicked = true"
      />
    </template>

    <template #fields>
      <SelectRow
        v-model="source"
        :label="t('inflows.source')"
        :options="sourceOptions"
        :disabled="Boolean(inflow)"
        data-testid="inflow-source"
      />

      <InputRow
        v-if="isNew"
        v-model="newName"
        :label="t('inflows.newName')"
        required
        :error="errors.newName"
        maxlength="80"
        data-testid="inflow-new-name"
      />

      <InputRow
        :model-value="receivedOn"
        :label="t('inflows.date')"
        type="date"
        :max="today"
        :invalid-text="t('form.dateUnfinished')"
        required
        :error="errors.date"
        data-testid="inflow-date"
        @invalid-change="dateUnfinished = $event"
        @update:model-value="pickDate"
      />

      <SelectRow
        v-model="accountId"
        :label="t('inflows.account')"
        :options="accountOptions"
        :error="lost"
        data-testid="inflow-account"
      />

      <Motion v-if="cross" class="flex flex-col gap-1" v-bind="fade">
        <MoneyRow
          v-model="credited"
          :label="`${t('inflows.credited')} · ${account?.currency}`"
          required
          :error="errors.credited"
          :currency="account?.currency"
          :scale="scaleOf(account?.currency)"
          :locale="uiLocale"
          :invalid-text="t('money.checkAmount', { scale: scaleOf(account?.currency) })"
          data-testid="inflow-credited"
          @invalid-change="creditInvalid = $event"
        />
        <span v-if="hint" data-testid="inflow-hint" class="text-muted-foreground px-3 text-xs">
          {{ t('inflows.hint', { amount: hint }) }}
        </span>
        <span v-if="realised" data-testid="inflow-rate" class="text-muted-foreground px-3 text-xs">
          {{ t('inflows.rate', { from: currencyCode, to: account?.currency, rate: realised }) }}
        </span>
      </Motion>
    </template>

    <div class="flex flex-col gap-2">
      <Button
        type="button"
        variant="ghost"
        size="sm"
        class="min-h-11 self-start"
        :aria-expanded="more"
        aria-controls="inflow-more-fields"
        data-testid="inflow-more"
        @click="toggled = !more"
      >
        {{ t('inflows.more') }}
      </Button>
      <!-- `v-show`, not `v-if`: the button's `aria-controls` has to point at an element that exists. -->
      <div v-show="more" id="inflow-more-fields" ref="moreFields" class="flex flex-col gap-2">
        <MoneyRow
          v-model="usdRate"
          :label="t('inflows.usdRate')"
          :optional="t('form.optional')"
          :hint="t('inflows.usdRateHint', { code: currencyCode })"
          :scale="10"
          :locale="uiLocale"
          :invalid-text="t('money.checkAmount', { scale: 10 })"
          data-testid="inflow-usd-rate"
          @invalid-change="rateInvalid = $event"
        />
        <NoteRow v-model="note" :label="t('inflows.note')" maxlength="1000" />
      </div>
    </div>

    <div v-if="inflow" class="border-border/60 grid gap-2 border-t pt-3">
      <Button
        type="button"
        variant="ghost"
        class="text-destructive min-h-11"
        data-testid="inflow-delete"
        @click="del"
      >
        {{ t('inflows.delete') }}
      </Button>
    </div>

    <SavedBefore
      :failure="saved"
      :to="(made) => `/plan/income/${made.incomeSourceId ?? made.id}`"
      @open="openSaved"
      @another="submit"
    />
  </QuickActionSheet>
</template>
