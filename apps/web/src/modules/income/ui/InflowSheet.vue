<script setup lang="ts">
/**
 * Money that arrived. The source decides the currency; an Account is optional,
 * and when its currency differs the person types what actually reached it — the
 * app never converts a balance by itself (ADR 0002). The day's rate is an offer to press,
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
import { formatDay, formatDayAndMonth, formatMonth } from '@/shared/dates/format';
import { formatMoney, formatRate } from '@/shared/money/format';
import SuggestedAmount from '@/shared/money/SuggestedAmount.vue';
import { useTaken } from '@/shared/money/use-taken';
import { Motion } from 'motion-v';
import type {
  CreateInflowInput,
  IncomeSourceDto,
  InflowDto,
  UpdateInflowInput,
} from '@magermoney/contracts';
import { Decimal, Money, deriveInflowCredit, type Currency, type Inflow } from '@magermoney/domain';
import {
  announce,
  Button,
  fade,
  focusFirstInvalid,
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
import { AppCurrencySelect, useCurrencies, useCurrencyRegistry } from '@/modules/currencies';
import { useDisplayCurrency, useNewRecordCurrency, useRateSuggestion } from '@/modules/rates';
import { useOnline } from '@/shared/api/online';
import { errorKeyFor, queuedDeleteErrorKeyFor, staysFor } from '@/shared/api/error-messages';
import { RecordChangedError } from '@/shared/api/edits';
import { SavedBeforeError } from '@/shared/api/idempotency';
import type { RefusedWrite } from '@/shared/api/unsaved-writes';
import type { DateLocale } from '@/shared/dates/format';
import {
  ChangedElsewhere,
  DeleteQuestion,
  SavedBefore,
  useDeleteQuestion,
  useFormCheck,
  useRecorded,
  useWriteHold,
  type Recorded,
  type Say,
} from '@/shared/forms';
import ReadProblem from '@/shared/layout/ReadProblem.vue';
import { inflowChanges } from '../application/inflow-changes';
import { useAmountCurrency, type AmountSaid } from '../application/use-amount-currency';
import { paydayOptions } from '../application/payday';
import { useExpectedPayout } from '../application/use-expected-payout';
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
import { todayIso, useToday } from '@/shared/dates/today';

const props = withDefaults(
  defineProps<{
    open: boolean;
    sourceId?: string;
    markThrough?: string;
    /** A parent sheet may take the message so Undo is within reach of its keyboard. */
    report?: ((receipt: Recorded) => boolean) | undefined;
    settling?: (receipt: Inflow) => { date: string; next: string | undefined } | undefined;
    /**
     * A balance written already may hold this money: no account is put in, or it would be there
     * twice. These are the words that say so under the field.
     */
    held?: string;
    /** When the money came, where that is known better than «today»: the day of the balance that has it. */
    day?: string;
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
    /** What a refused edit of `inflow` has for it: the person has it before them to put right. */
    over?: UpdateInflowInput;
    /** Which write of that list this is: a new one is sent on under its key, and it is let go once saved. */
    refused?: RefusedWrite;
  }>(),
  {
    sourceId: undefined,
    markThrough: undefined,
    report: undefined,
    settling: undefined,
    held: undefined,
    day: undefined,
    inflow: undefined,
    types: () => [],
    type: '',
    draft: undefined,
    over: undefined,
    refused: undefined,
  },
);
const emit = defineEmits<{
  'update:open': [open: boolean];
  'update:type': [type: string];
  /** The inflow went out, or was parked to go out: whoever opened the sheet with a draft can let that one go. */
  saved: [refused?: string];
}>();

const NEW_SOURCE = '__new__';
const NO_ACCOUNT = '';
const { t, locale } = useI18n();
const uiLocale = computed(() => locale.value as DateLocale);
const amountLocale = computed(() => locale.value as AmountLocale);
const { toast } = useToast();
const online = useOnline();
const { dtos: sources, sources: schedules } = useIncomeSources();
const { accounts } = useAccounts();
const currencies = useCurrencies();
const { options: reportingCurrencies } = useDisplayCurrency();
const registry = useCurrencyRegistry();
const { create, undoOf, fresh, isPending: creating } = useCreateInflow();
const { update, isPending: updating } = useUpdateInflow();
const { remove } = useDeleteInflow();
const question = useDeleteQuestion<InflowDto>();
const {
  create: createSource,
  fresh: freshSource,
  isPending: creatingSource,
} = useCreateIncomeSource();
const { update: updateSource, isPending: updatingSource } = useUpdateIncomeSource();

const source = ref('');
/** The person chose the source, or has begun a new one: the lists do not choose for them any more. */
const sourceTouched = ref(false);
const newName = ref('');
/** The currency of a new source. */
const newCurrency = ref('');
const currencyPicked = ref(false);
const amount = ref('');
/** The person said how much: by typing it, or by taking the payout that is offered. */
const amountTyped = ref(false);
const paid = useTaken(amount);
const said = shallowRef<AmountSaid>({ code: '' });
useNewRecordCurrency({
  taken: () =>
    !props.open || (newCurrency.value !== '' && (currencyPicked.value || amountTyped.value)),
  put: (code) => (newCurrency.value = code),
});
const receivedOn = ref(todayIso());
/** Until then the day is today's, and turns with it: a sheet may be left open over midnight. */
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
/** The person chose the account, or none: until then it follows the source. */
const accountTouched = ref(false);
const {
  unknown: accountUnknown,
  gone: accountGone,
  problem: accountsProblem,
  retry: askAccounts,
  retrying: askingAccounts,
} = useNamedAccounts(
  () => [accountId.value],
  () => Boolean(props.inflow),
);
const credited = ref('');
const arrived = useTaken(credited);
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

const today = useToday();
watch(today, (now) => {
  if (!dateTouched.value && !props.inflow) receivedOn.value = props.day ?? now;
});
// Only Home's pay question is restricted to personal money.
const personalOnly = computed(() => props.held !== undefined);
const currentSources = computed(() =>
  sources.value.filter(
    (s) =>
      (!personalOnly.value || !s.separate) &&
      (s.activeTo === null || s.activeTo >= today.value || s.id === props.inflow?.incomeSourceId),
  ),
);
const activeAccounts = computed(() =>
  accounts.value.filter((a) => a.archivedAt === null || a.id === props.inflow?.accountId),
);
const chosenSource = computed(() => sources.value.find((s) => s.id === source.value));
// A resumed draft or a fresh list can change the rule after an account was chosen.
watch([chosenSource, accountId], ([chosen, id]) => {
  if (chosen?.separate && id !== NO_ACCOUNT) pickAccount(NO_ACCOUNT);
});
const sourceOptions = computed(() => [
  ...currentSources.value.map((s) => ({
    value: s.id,
    label: [s.name, s.currency, s.separate ? t('income.separate') : ''].filter(Boolean).join(' · '),
  })),
  ...(props.inflow ? [] : [{ value: NEW_SOURCE, label: t('inflows.newSource') }]),
]);
const { money, needsCode } = useAccountMoney();
/** Only for a new inflow: a saved one, or one being put right, says itself how much it was. */
const payout = useExpectedPayout(() =>
  props.open &&
  !props.inflow &&
  !props.draft &&
  chosenSource.value &&
  !chosenSource.value.separate &&
  receivedOn.value !== ''
    ? { sourceId: chosenSource.value.id, on: receivedOn.value }
    : undefined,
);
const advance = ref<string>();
// The schedule question was asked as of today, even when entering a past receipt.
const fromMark = computed(() => props.markThrough && source.value === props.sourceId);
const options = computed(() => {
  if (
    !props.open ||
    props.inflow ||
    props.settling ||
    !chosenSource.value?.version ||
    !receivedOn.value ||
    dateUnfinished.value
  )
    return [];
  const choices = paydayOptions(
    schedules.value.find((s) => s.id === source.value),
    fromMark.value ? (props.day ?? today.value) : receivedOn.value,
    uiLocale.value,
  );
  if (!choices[0] || choices[0].value <= receivedOn.value) return [];
  // When the source ends after one last payment there is no later date to pick.
  if (choices.length === 1 && chosenSource.value.activeTo)
    choices.push({ value: 'received', label: t('income.received'), through: choices[0].value });
  return choices;
});
watch(
  [source, receivedOn],
  ([id], [previous]) => {
    if (id === previous && fromMark.value) return;
    advance.value = '';
  },
  { flush: 'sync' },
);
// A sheet can open before its list of sources arrives.
const selected = computed(() => {
  if (advance.value !== undefined) return advance.value;
  const prior = props.markThrough ?? props.draft?.payday?.date;
  return options.value.find((o) => prior && o.through === prior)?.value ?? '';
});
const through = computed(() => options.value.find((o) => o.value === selected.value)?.through);
const unavailable = computed(
  () =>
    selected.value &&
    selected.value !== 'received' &&
    !options.value.some((o) => o.value === selected.value),
);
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
  paid.type(value);
  amountTyped.value = true;
}
function takePayout(value: string) {
  paid.take(value);
  amountTyped.value = true;
}

/**
 * Choosing another source moves the account to that source's usual one, and
 * takes away an amount that was the other source's payout.
 */
function pickSource(id: string) {
  paid.drop();
  source.value = id;
  sourceTouched.value = true;
  accountTouched.value = false;
  accountId.value = usualAccount(chosenSource.value);
}

function pickAccount(id: string) {
  accountId.value = id;
  accountTouched.value = true;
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

/**
 * Where the source's money usually goes, unless that account is out of use. One
 * the list does not know stays chosen: the list may be an old one, and the money
 * would go past the account with nobody having said so.
 */
function newerBalance(id: string) {
  const at = accounts.value.find((a) => a.id === id)?.balanceRecordedAt;
  return (
    !!at &&
    !!receivedOn.value &&
    receivedOn.value < today.value &&
    at.slice(0, 10) > receivedOn.value
  );
}
const defaultSkipped = computed(
  () =>
    !props.draft &&
    !props.inflow &&
    !accountTouched.value &&
    newerBalance(chosenSource.value?.defaultAccountId ?? NO_ACCOUNT),
);
watch(defaultSkipped, (skipped) => {
  if (!props.inflow && !props.draft && !accountTouched.value)
    accountId.value = skipped ? NO_ACCOUNT : usualAccount(chosenSource.value);
});
function usualAccount(from: IncomeSourceDto | undefined): string {
  const id = (from?.separate || props.held ? undefined : from?.defaultAccountId) ?? NO_ACCOUNT;
  return newerBalance(id) || accounts.value.some((a) => a.id === id && a.archivedAt !== null)
    ? NO_ACCOUNT
    : id;
}
// In the "+" prefer personal income, but a separate source can be the only one.
const firstSource = () =>
  props.sourceId ??
  currentSources.value.find((s) => !s.separate)?.id ??
  currentSources.value[0]?.id ??
  NEW_SOURCE;

function reset() {
  priming = true;
  void nextTick(() => (priming = false));
  const i = props.inflow ?? (props.draft ? fromDraft(props.draft) : undefined);
  source.value = i?.incomeSourceId ?? firstSource();
  sourceTouched.value = false;
  newName.value = '';
  amount.value = i?.amount ?? '';
  amountTyped.value = false;
  paid.fresh();
  arrived.fresh();
  receivedOn.value = i?.receivedOn ?? props.day ?? todayIso();
  const previous = props.draft?.payday;
  advance.value = previous && 'next' in previous ? previous.next : undefined;
  dateTouched.value = !props.inflow && props.draft?.receivedOn !== undefined;
  accountId.value = i ? (i.accountId ?? NO_ACCOUNT) : usualAccount(chosenSource.value);
  accountTouched.value = false;
  credited.value = i?.creditedAmount ?? '';
  usdRate.value = i?.realisedRateToUsd ?? '';
  toggled.value = undefined;
  filled.value = Boolean(i?.realisedRateToUsd || i?.note);
  note.value = i?.note ?? '';
  said.value = { code: props.draft?.currency ?? '' };
  if (props.inflow && props.over) fill(props.inflow, props.over, true);
}
/**
 * An inflow with what the person writes over it. What reached the account is empty
 * where it has to be entered `again`: it was typed for another one.
 */
function fill(now: InflowDto, over: UpdateInflowInput, again: boolean) {
  /* Filled in by the sheet, not by the person: what reached the account stays with it. */
  priming = true;
  void nextTick(() => (priming = false));
  const next = { ...now, ...over };
  asSeen.value = now;
  amount.value = next.amount;
  amountTyped.value = 'amount' in over;
  accountId.value = next.accountId ?? NO_ACCOUNT;
  accountTouched.value = 'accountId' in over;
  credited.value = again ? '' : (next.creditedAmount ?? '');
  arrived.fresh();
  usdRate.value = next.realisedRateToUsd ?? '';
  note.value = next.note ?? '';
  receivedOn.value = next.receivedOn;
  dateTouched.value = 'receivedOn' in over;
}
/** The first try is saved with other values: `SavedBefore` asks what to do about it. */
const saved = shallowRef<SavedBeforeError>();
/** The inflow being changed, as it was when the sheet opened, or as the person was last shown it. */
const asSeen = shallowRef<InflowDto>();
/** Changed elsewhere since then: `ChangedElsewhere` asks what to do about it. */
const changed = shallowRef<RecordChangedError>();
/** Which refused write the question is about: the one open now may be another. */
let askedOf: string | undefined;
const hold = useWriteHold('inflow', () => props.open);
const written = useRecorded(hold.told);
/** The source this receipt has already made: a repeat after the receipt failed must not make another. */
let made: { id: string; name: string; currency: string } | undefined;
useSheetStart(
  () => props.open,
  () => {
    currencyPicked.value = false;
    made = undefined;
    saved.value = undefined;
    changed.value = undefined;
    asSeen.value = props.inflow;
    hold.opened();
    fresh(props.refused?.key);
    freshSource();
    forget();
    reset();
  },
);
/**
 * The sheet can open before the lists arrive, or over old ones. What the person
 * has not chosen follows the fresh list, and nothing they typed is lost. With
 * the amount in, an account that went out of use stays and is named (`lost`):
 * it does not turn into «no account» by itself.
 */
watch([sources, accounts], () => {
  if (props.inflow || props.draft) return;
  const begun = sourceTouched.value || currencyPicked.value || newName.value !== '';
  if (!begun && (isNew.value || amount.value === '')) source.value = firstSource();
  if (accountTouched.value) return;
  const usual = usualAccount(chosenSource.value);
  if (usual !== NO_ACCOUNT || amount.value === '') accountId.value = usual;
});

const isNew = computed(() => source.value === NEW_SOURCE);
const currencyCode = computed(() =>
  isNew.value ? newCurrency.value : (props.inflow?.currency ?? chosenSource.value?.currency ?? ''),
);
const former = useAmountCurrency(said, {
  amount,
  source,
  code: currencyCode,
  carries: (picked) => isNew.value || (picked && amountTyped.value),
  changed: () => (credited.value = usdRate.value = ''),
});
/** Worded where it is shown: the amount itself never leaves the mask. */
const amountWas = computed(
  () =>
    former.value &&
    t('inflows.amountWas', {
      was: formatMoney(former.value.amount, former.value.code, uiLocale.value, {
        ...currencyOf(former.value.code),
        showCode: true,
      }),
      code: currencyCode.value,
    }),
);
const account = computed(() => accounts.value.find((a) => a.id === accountId.value));
/**
 * Deleted or archived on another device meanwhile. A new inflow would go out
 * with no account, or to one that is out of use, and say nothing of it.
 */
const lost = computed(() => {
  if (props.inflow || accountId.value === NO_ACCOUNT) return undefined;
  if (!account.value) return accountGone(accountId.value) ? t('inflows.accountGone') : undefined;
  return account.value.archivedAt === null ? undefined : t('inflows.accountArchived');
});
/**
 * An account is chosen and the list does not say what it is kept in: there is
 * none yet, or it is an old one. The button waits. What else an inflow holds has
 * nothing to do with it and is not held up.
 */
const accountsLate = computed(() => accountUnknown.value && (!props.inflow || amountTyped.value));
const heldBy = computed(() => {
  if (personalOnly.value && chosenSource.value?.separate) return t('inflows.nowSeparate');
  if (isNew.value && !online.value) return t('inflows.newSourceOffline');
  return accountsLate.value ? t('form.accountsLate') : undefined;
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

/* What the rate made of one amount is not what it makes of another. */
watch(amount, () => arrived.drop());

const cross = computed(() =>
  Boolean(account.value && account.value.currency !== currencyCode.value),
);
const scaleOf = (code: string | undefined) =>
  currencies.value.find((c) => c.code === code)?.scale ?? 2;
const currencyOf = (code: string): Currency =>
  registry.value.get(code).unwrapOr({ code, kind: 'fiat', scale: scaleOf(code) });

const suggested = useRateSuggestion(() =>
  cross.value && account.value
    ? { amount: amount.value, from: currencyCode.value, to: account.value.currency }
    : undefined,
);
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
const busy = computed(
  () =>
    hold.held.value ||
    creating.value ||
    updating.value ||
    creatingSource.value ||
    updatingSource.value,
);
/** Said where it stands in the way: a note is changed without a word about the accounts. */
const accountsUnread = computed(() =>
  busy.value || (props.inflow && !accountsLate.value) ? undefined : accountsProblem.value,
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
    (s) => !s.separate && s.name.toLowerCase() === name.toLowerCase() && s.currency === currency,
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
    const { saved: first } = e;
    if (first && !e.same)
      await updateSource(first.id, typed, sources.value.find((s) => s.id === first.id) ?? {});
    e.settle();
    return e.saved?.id ?? (await create()).id;
  }
}

/** What a new inflow is told by once it is written; the sheet may be open for another one by then. */
function wordsFor(from: string): () => string {
  const to = account.value;
  const sum = { value: amount.value, code: currencyCode.value };
  const reached = cross.value ? credited.value : undefined;
  return () => {
    const names = { source: from, account: to?.name ?? '' };
    if (amountsHidden()) return t(to ? 'written.inflowHidden' : 'written.looseHidden', names);
    const words = { ...names, amount: money(sum.value, sum.code) };
    if (!to) return t('written.loose', words);
    return reached === undefined
      ? t('written.inflow', words)
      : t('written.inflowTwo', { ...words, credited: money(reached, to.currency) });
  };
}

/** It goes into a month the person has seen closed: they are told that its result is another one now. */
const withClosed = (what: () => string, month: string | null | undefined) =>
  month
    ? () =>
        `${what()} ${t('written.closedMonth', { month: formatMonth(`${month}-01`, locale.value as DateLocale) })}`
    : what;

/** What the person has changed of an inflow that is there. */
const changesOf = (seen: InflowDto) =>
  inflowChanges(seen, {
    amount: amount.value,
    accountId: accountTouched.value ? accountId.value || null : undefined,
    creditedAmount: cross.value ? credited.value : undefined,
    receivedOn: dateTouched.value ? receivedOn.value : undefined,
    realisedRateToUsd: usdRate.value || null,
    note: note.value.trim() || null,
  });
async function submit() {
  /* «One more» comes here past the button, so what holds the button is asked again. */
  if (busy.value || heldBy.value) return;
  if (!check()) {
    /* What is wrong may be folded away. */
    if (errors.rate) toggled.value = true;
    return;
  }
  const letGo = hold.take();
  if (!letGo) return;
  const here = hold.here();
  const refused = props.refused?.id;
  saved.value = undefined;
  changed.value = undefined;
  try {
    const noteValue = note.value.trim() || null;
    // A write made with no network is parked on the device rather than lost, so
    // the sheet closes and says so instead of waiting for a connection.
    let tell = () => announce(t('pending.saved'));
    if (props.inflow) {
      const seen = asSeen.value ?? props.inflow;
      const patch = changesOf(seen);
      if (
        Object.keys(patch).length > 0 &&
        (await update(
          seen.id,
          patch,
          [seen.accountId, accountId.value].filter((x): x is string => Boolean(x)),
          seen,
        )) === 'parked'
      )
        tell = () => untilNextSheet(toast(t('offline.saved')));
    } else {
      const from = isNew.value ? newName.value.trim() : (chosenSource.value?.name ?? '');
      const newSource = isNew.value;
      const what = wordsFor(from);
      const incomeSourceId = await resolveSourceId();
      const cutoff = through.value
        ? { date: through.value, next: selected.value === 'received' ? undefined : selected.value }
        : props.settling?.({
            id: 'draft',
            incomeSourceId,
            amount: Money.of(amount.value, currencyOf(currencyCode.value)),
            receivedOn: receivedOn.value,
            accountId: null,
            creditedAmount: null,
            realisedRateToUsd: null,
            note: null,
          });
      const made = await create({
        incomeSourceId,
        ...(cutoff && chosenSource.value?.version
          ? {
              payday: {
                date: cutoff.date,
                payDays: chosenSource.value.payDays,
                paidThrough: chosenSource.value.paidThrough ?? null,
                ...(cutoff.next ? { next: cutoff.next } : {}),
              },
            }
          : {}),
        amount: amount.value,
        // Said, not left to the source: a parked write may find it in another currency.
        currency: currencyCode.value,
        // The day the person sees: the server's own may be another one near midnight.
        receivedOn: receivedOn.value,
        ...(accountId.value === NO_ACCOUNT ? {} : { accountId: accountId.value }),
        ...(cross.value ? { creditedAmount: credited.value } : {}),
        ...(usdRate.value === '' ? {} : { realisedRateToUsd: usdRate.value }),
        note: noteValue,
      });
      tell = () => {
        const receipt: Recorded =
          made === 'parked'
            ? { parked: true, what }
            : {
                parked: false,
                what: withClosed(what, made.closedMonth),
                undo: undoOf(made),
                left: newSource ? () => t('written.sourceKept', { name: from }) : undefined,
              };
        if (!props.report?.(receipt)) written(receipt);
      };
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
    else hold.told(toast(() => t(errorKeyFor(e, 'inflows.failed'))));
  }
}
/**
 * Changed elsewhere since the sheet was opened. The sheet starts anew from the
 * record as it was shown just now, with what goes over it, and is sent again:
 * by the person, where there is something they have to enter first.
 */
function settle({ now }: RecordChangedError, over: UpdateInflowInput, enter = false) {
  fill(now as unknown as InflowDto, over, enter);
  if (enter) void enterAgain();
  else void submit();
}
/** The person is taken to what they have to enter: it is empty, and marked as such. */
async function enterAgain() {
  check();
  await nextTick();
  focusFirstInvalid(document.querySelector<HTMLElement>('[data-testid="inflow-credited"]'));
}
/** What an inflow does not say itself: the names of its accounts, and what they are kept in. */
const says: Say = (field, of) => {
  if (field === 'incomeSourceId')
    return sources.value.find((one) => one.id === of.incomeSourceId)?.name;
  if (field !== 'accountId' && field !== 'creditedAmount') return undefined;
  const at = accounts.value.find((a) => a.id === of.accountId);
  if (field === 'accountId')
    return of.accountId === null ? t('inflows.noAccount') : at && `${at.name} · ${at.currency}`;
  return at && of.creditedAmount
    ? { value: String(of.creditedAmount), code: at.currency }
    : undefined;
};

const deleting = ref(false);
async function del(inflow: InflowDto) {
  const here = hold.here();
  deleting.value = true;
  const answered = hold.wait();
  try {
    const outcome = await remove(inflow);
    if (here()) emit('update:open', false);
    if (outcome === 'parked') untilNextSheet(toast(t('offline.deleted')));
    else announce(t('pending.deleted'));
  } catch (e) {
    if (props.open && here() && question.askAgain(e)) {
      /* Under the question is the inflow as it is now, unless the person has begun to correct it. */
      const seen = asSeen.value;
      if (question.about.value && seen && Object.keys(changesOf(seen)).length === 0)
        fill(question.about.value, {}, false);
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
    :title="inflow ? t('inflows.editTitle') : t('inflows.title')"
    :amount="amount"
    :amount-label="t('inflows.amount')"
    :amount-error="amountWas ?? errors.amount ?? errors.currency"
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
    :busy-label="t(inflow ? 'pending.saving' : 'pending.recording')"
    :waits="deleting"
    :held-by="heldBy"
    data-testid="inflow-form"
    @update:open="emit('update:open', $event)"
    @update:amount="typeAmount"
    @update:type="emit('update:type', $event)"
    @amount-invalid-change="amountInvalid = $event"
    @confirm="submit"
    @shown="props.over && enterAgain()"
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
      <SuggestedAmount
        v-if="payout && !through"
        :source="t('suggest.payout', { date: formatDayAndMonth(payout.date, uiLocale) })"
        :value="payout.amount.toString()"
        :text="money(payout.amount.toString(), payout.amount.currency.code)"
        :field="amount"
        :read-only="amountInvalid"
        data-testid="inflow-payout"
        @take="takePayout"
      />
      <SelectRow
        :model-value="source"
        :label="t('inflows.source')"
        :options="sourceOptions"
        :disabled="Boolean(inflow)"
        data-testid="inflow-source"
        @update:model-value="pickSource"
      />

      <InputRow
        v-if="isNew"
        v-model="newName"
        :label="t('inflows.newName')"
        required
        :error="errors.newName"
        maxlength="80"
        data-testid="inflow-new-name"
        @focusin="sourceTouched = true"
      />

      <InputRow
        :model-value="receivedOn"
        :label="t('inflows.date')"
        type="date"
        :empty-text="t('form.dateEmpty')"
        :max="today"
        :invalid-text="t('form.dateUnfinished')"
        required
        :error="errors.date"
        data-testid="inflow-date"
        @invalid-change="dateUnfinished = $event"
        @update:model-value="pickDate"
      />

      <p v-if="unavailable" class="text-sm text-muted-foreground" data-testid="payday-unavailable">
        {{ t('income.unavailable', { date: formatDay(selected, uiLocale) }) }}
      </p>
      <SelectRow
        v-if="options.length > 1"
        :model-value="through ? selected : options[0]!.value"
        :options="options"
        :label="t('income.when')"
        :hint="
          through
            ? t('income.willMark', { date: formatDayAndMonth(through, uiLocale) })
            : t('income.earlyHint')
        "
        data-testid="inflow-next-payday"
        @update:model-value="advance = $event"
      />

      <SelectRow
        v-if="!chosenSource?.separate"
        :model-value="accountId"
        :label="t('inflows.account')"
        :options="accountOptions"
        :hint="props.held ?? (defaultSkipped ? t('income.newerBalance') : undefined)"
        :error="lost"
        data-testid="inflow-account"
        @update:model-value="pickAccount"
      />
      <ReadProblem
        v-if="!chosenSource?.separate && accountsUnread"
        :state="accountsUnread"
        :title="t('accounts.balance.accountsProblem')"
        :pending="askingAccounts"
        @retry="askAccounts"
      />

      <Motion v-if="cross" class="flex flex-col gap-1" v-bind="fade">
        <MoneyRow
          :model-value="credited"
          :label="`${t('inflows.credited')} · ${account?.currency}`"
          required
          :error="errors.credited"
          :currency="account?.currency"
          :scale="scaleOf(account?.currency)"
          :locale="uiLocale"
          :invalid-text="t('money.checkAmount', { scale: scaleOf(account?.currency) })"
          data-testid="inflow-credited"
          @update:model-value="arrived.type"
          @invalid-change="creditInvalid = $event"
        />
        <SuggestedAmount
          v-if="suggested && account"
          :source="
            t(suggested.stale ? 'suggest.staleRate' : 'suggest.rate', {
              date: formatDayAndMonth(suggested.date, uiLocale),
            })
          "
          :value="suggested.value"
          :text="money(suggested.value, account.currency)"
          :field="credited"
          approximate
          :stale="suggested.stale"
          :read-only="Boolean(inflow) || creditInvalid"
          data-testid="inflow-hint"
          @take="arrived.take"
        />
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
        :disabled="busy"
        :pending="deleting"
        :pending-label="t('pending.deleting')"
        data-testid="inflow-delete"
        @click="question.ask(asSeen ?? props.inflow)"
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
    <ChangedElsewhere
      :failure="changed"
      :say="says"
      @mine="settle($event, $event.mine, $event.again.length > 0)"
      @theirs="settle($event, $event.rest)"
    />
  </QuickActionSheet>

  <DeleteQuestion
    v-if="props.inflow"
    :question="question"
    :title="t('inflows.deleteTitle')"
    :body="t(question.about.value?.accountId ? 'inflows.deleteBody' : 'inflows.deleteLoose')"
    :confirm="t('inflows.delete')"
    :cancel="t('inflows.cancel')"
    :names="['amount', 'incomeSourceId', 'accountId', 'receivedOn']"
    :say="says"
    testid="inflow-delete"
    @confirm="del"
  />
</template>
