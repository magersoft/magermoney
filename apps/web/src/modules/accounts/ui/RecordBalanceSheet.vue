<script setup lang="ts">
/**
 * "How much is on it now." The first thing the "+" opens, and what an account's
 * own button opens for that account. Without an `accountId` the account is
 * chosen here, one tap on a list above the amount; nothing is chosen for the
 * person, because a balance written to the wrong account is worse than a tap.
 * With one account there is nothing to choose.
 *
 * The same quick-action sheet the expense, the
 * transfer and the inflow are written in: the amount largest, the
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
 *
 * In a `round` it is one of several balances brought up to date in a row
 * (`OldBalances`): it says how old this one is, can be passed over, and takes
 * «it has not changed» for an answer, which is an ordinary new entry with the
 * same amount. What is written does not close it but gives way to the `next`
 * account, in the same field, so a phone keeps its keys up. The record before is
 * told at the foot of the sheet, where it can be undone: a toast would lie over
 * the name of the account that is asked about now. An account that goes to the
 * archive meanwhile takes no balance from it: the round is over the active ones.
 */
import {
  computed,
  nextTick,
  onDeactivated,
  onScopeDispose,
  ref,
  shallowRef,
  useTemplateRef,
  watch,
} from 'vue';
import { useI18n } from 'vue-i18n';
import { useRouter } from 'vue-router';
import { useApi } from '@/shared/api/use-api';
import { canAsk, type Distribution } from '../application/distribution';
import { onlineManager, useQueryClient } from '@tanstack/vue-query';
import type { BalanceEntryDto, RecordBalanceInput } from '@magermoney/contracts';
import {
  announce,
  amountsHidden,
  Button,
  FieldRow,
  InputRow,
  NoteRow,
  QuickActionSheet,
  revealFirst,
  Skeleton,
  useSheetStart,
  untilNextSheet,
  useToast,
  type SegmentedOption,
} from '@magermoney/ui';
import { useCurrencies } from '@/modules/currencies';
import { ApiError } from '@/shared/api/client';
import { errorKeyFor, queuedDeleteErrorKeyFor, staysFor } from '@/shared/api/error-messages';
import { RecordChangedError } from '@/shared/api/edits';
import { SavedBeforeError } from '@/shared/api/idempotency';
import type { RefusedWrite } from '@/shared/api/unsaved-writes';
import { fromLocalInputKeeping, toLocalInput, type DateLocale } from '@/shared/dates/format';
import {
  ChangedElsewhere,
  DeleteQuestion,
  RecordedLine,
  SavedBefore,
  useDeleteQuestion,
  useFormCheck,
  useRecorded,
  useRecordedInPlace,
  useWriteHold,
  type Recorded,
  type Say,
} from '@/shared/forms';
import ReadProblem from '@/shared/layout/ReadProblem.vue';
import { DOUBLE_TAP_MS, usePressBegan } from '@/shared/layout/double-tap';
import { useReadRegion } from '@/shared/query/screen-state';
import { balanceChange, sameBalance } from '../application/balance-change';
import { useAccountMoney } from '../application/use-account-money';
import { ACCOUNTS_KEY, useAccounts, useLastSeenAccount } from '../application/use-accounts';
import {
  useDeleteBalance,
  useEditBalance,
  useRecordBalance,
} from '../application/use-record-balance';
import { useAccountsAnswer, useBalanceNow } from '../application/use-balance-now';
import { useUpdatedWords } from '../application/use-updated-words';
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
  /** One of several accounts gone through in a row; `accountId` changes while it is open. */
  round?: boolean;
  closing?: boolean;
}>();
const emit = defineEmits<{
  'update:open': [open: boolean];
  'update:type': [type: string];
  /** The balance went out, or was parked to go out: whoever opened the sheet with a draft can let that one go. */
  saved: [refused?: string];
  /** In a round: this account is written, unchanged or passed over. */
  next: [finish: () => boolean];
  /** In a round: the record of this account is taken back, so its balance is as old as it was. */
  undone: [accountId: string];
}>();

const { t, locale } = useI18n();
const { toast } = useToast();
const router = useRouter();
/** The entry was not the newest one any more, and the person goes on with a new balance. */
const anew = ref(false);
const entry = computed(() => (anew.value ? undefined : props.entry));
const { accounts } = useAccounts();
const active = computed(() => accounts.value.filter((a) => a.archivedAt === null));
const choosing = computed(() => props.accountId === undefined);
const picked = ref('');
/** The list is there until an account is chosen, and again when the person wants another one. */
const listOpen = ref(true);
/** With one account there is no question to ask. */
const only = computed(() => (active.value.length === 1 ? active.value[0]?.id : undefined));
const accountId = computed(() => props.accountId ?? (picked.value || only.value || ''));
const awaitingAccount = computed(() => choosing.value && !accountId.value);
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
/**
 * A round is about active accounts, and so is a balance that was refused for that
 * and is put right here. On the screen of an archived account its balance is still
 * written: there the person sees where it is.
 */
const onlyActive = computed(() => props.round || props.draft?.activeAt !== undefined);
/** The server said that it is in the archive, and the list here does not know yet: its next answer decides. */
const refusedArchived = ref(false);
useAccountsAnswer(() => (refusedArchived.value = false));
/** What no press can mend: nowhere to write it to. */
const heldBy = computed(() => {
  if (onlyActive.value && (account.value?.archivedAt || refusedArchived.value))
    return t(props.round ? 'accounts.old.archived' : 'errors.accountArchivedMeanwhile');
  if (nowhere.value) return t('accounts.balance.noAccounts');
  if (unread.value) return t('accounts.balance.accountsProblem');
  return gone.value && !choosing.value ? t('accounts.balance.accountGone') : undefined;
});
const client = useQueryClient();
const api = useApi();
const questions: Distribution[] = [];
const step = ref(-1);
const DistributionSheet = shallowRef<typeof import('./balance-questions').BalanceDistribution>();
const currentQuestion = computed(() => (step.value < 0 ? undefined : questions[step.value]));
const correction = shallowRef<{ accountId: string; entry?: BalanceEntryDto }>();
function finish() {
  if (!questions.length) return false;
  last.clear();
  step.value = 0;
  return true;
}
function advance() {
  if (step.value + 1 < questions.length) step.value++;
  else emit('update:open', false);
}
function undoRound(id: string) {
  const at = questions.findIndex((q) => q.account.id === id);
  if (at >= 0) questions.splice(at, 1);
  emit('undone', id);
}
watch(
  () => props.open,
  (open) => {
    if (!open) {
      questions.length = 0;
      step.value = -1;
      correction.value = undefined;
    }
  },
);
const sheet = useTemplateRef<InstanceType<typeof QuickActionSheet>>('sheet');
const list = useTemplateRef<InstanceType<typeof AccountPick>>('list');
async function pick(id: string, keyboard = false) {
  if (awaitingAccount.value) forget();
  picked.value = id;
  listOpen.value = false;
  await nextTick();
  sheet.value?.showAccount();
  if (keyboard) sheet.value?.resumeAmount();
}
async function pickAnother() {
  listOpen.value = true;
  await nextTick();
  list.value?.focus();
}
const description = computed(() =>
  choosing.value && !nothingToChoose.value ? undefined : account.value?.name,
);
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
const HAS_SPENDS = 'balance_has_spends';
/** Why the server refused the date, until it is changed. */
const dateRefusal = shallowRef<ApiError>();
/**
 * Why the entry is not deleted, or not corrected, and what the person does instead:
 * its Spends go by it, so only its amount changes; or something newer stands on the
 * account, so what is there now is written down as a new balance.
 */
const refusal = ref<typeof HAS_SPENDS | 'entry_not_latest'>();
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
/** The entry being changed, as it was when the sheet opened, or as the person was last shown it. */
const asSeen = shallowRef<BalanceEntryDto>();
/** Changed elsewhere since then: `ChangedElsewhere` asks what to do about it. */
const changed = shallowRef<RecordChangedError>();
/** Which refused write the question is about: the one open now may be another. */
let askedOf: string | undefined;
const hold = useWriteHold('balance', () => props.open);
const written = useRecorded(hold.told);
/** In a round: the record before, told in the sheet itself. */
const last = useRecordedInPlace(() => props.open, hold.told);
/** In a round: how old this balance is, as it was when its turn came. The write itself makes it a new one. */
const age = ref('');
const updated = useUpdatedWords();
const announced = ref('');
/**
 * A round changes what stands in the sheet by itself, and so does an answer with
 * another balance. A tap that was on its way by then was meant for what stood
 * here before, and «it has not changed» would be said of a number nobody read.
 * Nor is a series of taps that began before then an answer, however long it goes on.
 */
let changedAt = Number.NEGATIVE_INFINITY;
const pressBegan = usePressBegan(() => props.round && props.open);
const tooSoon = () => props.round && pressBegan() - changedAt < DOUBLE_TAP_MS;
/**
 * «It has not changed» is said of the balance on the screen, so it is written
 * only while the server has the same one: another device may have written a newer
 * one or a transfer moved it, and a stale one put on top would undo that without
 * a word. The check in hand; whatever makes its answer be about something else
 * gives it up, and then the answer does nothing.
 */
const checking = shallowRef<symbol>();
const checked = ref<'moved' | 'unknown'>();
function giveUpCheck() {
  checking.value = undefined;
  checked.value = undefined;
}
watch(
  () => account.value?.balance,
  () => (changedAt = performance.now()),
);
function start() {
  age.value = account.value ? updated(account.value) : '';
  changedAt = performance.now();
  giveUpCheck();
  fresh(props.refused?.key);
  saved.value = undefined;
  changed.value = undefined;
  asSeen.value = entry.value;
  hold.opened();
  const draft = entry.value ? undefined : props.draft;
  amount.value = entry.value?.amount ?? draft?.amount ?? '';
  recordedAt.value = toLocalInput(
    entry.value?.recordedAt ?? draft?.recordedAt ?? new Date().toISOString(),
  );
  note.value = entry.value?.note ?? draft?.note ?? '';
  dateTouched.value = draft?.recordedAt !== undefined;
  draftAt.value = draft?.recordedAt;
  dateRefusal.value = undefined;
  refusal.value = undefined;
  refusedArchived.value = false;
  picked.value = '';
  listOpen.value = true;
  forget();
}
useSheetStart(
  () => props.open,
  () => {
    anew.value = false;
    start();
  },
);
watch(
  () => props.open,
  (now) => !now && giveUpCheck(),
  { flush: 'sync' },
);
/* The lock takes the sheet off the page and leaves it alive. */
onDeactivated(giveUpCheck);
onScopeDispose(giveUpCheck);
/* A number being typed is another answer to the same question. */
watch([amount, amountInvalid], ([value, invalid]) => (value || invalid) && giveUpCheck());
watch(
  () => props.accountId,
  async () => {
    if (!props.round || !props.open) return;
    start();
    announced.value = t('accounts.old.next', { name: account.value?.name ?? '' });
    await nextTick();
    sheet.value?.startOver();
  },
);
function setDate(value: string) {
  recordedAt.value = value;
  dateTouched.value = true;
  dateRefusal.value = undefined;
}

const dateError = computed(() => {
  if (dateRefusal.value?.code === HAS_SPENDS) return t('accounts.balance.dateFixed');
  if (dateRefusal.value) return t(errorKeyFor(dateRefusal.value, 'accounts.balance.failed'));
  if (!dateTouched.value || recordedAt.value === '') return undefined;
  const at = new Date(recordedAt.value).getTime();
  if (Number.isNaN(at)) return undefined;
  if (at > Date.now()) return t('errors.recordedInFuture');
  // A new entry goes after the newest one; an edited entry's neighbour is the server's to check.
  const latest = account.value?.balanceRecordedAt;
  if (!entry.value && latest && at < new Date(latest).getTime())
    return t('errors.recordedBeforePrevious');
  return undefined;
});

/** Editing the latest entry: the "before" is what that entry says now. */
const before = computed(() => asSeen.value?.amount ?? account.value?.balance ?? null);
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

const balanceNow = useBalanceNow();
const { edit, isPending: editing } = useEditBalance();
const { remove } = useDeleteBalance();
const writing = computed(() => hold.held.value || recording.value || editing.value);
const busy = computed(() => writing.value || last.undoing.value);
const question = useDeleteQuestion<BalanceEntryDto>();

const instead = useTemplateRef<{ $el: HTMLElement }>('instead');
function saysInstead(e: unknown): boolean {
  if (!(e instanceof ApiError)) return false;
  if (e.code !== HAS_SPENDS && e.code !== 'entry_not_latest') return false;
  refusal.value = e.code;
  void nextTick(() => instead.value?.$el.focus());
  return true;
}
/** What was typed over the entry is meant for the balance, whichever entry holds it. */
async function goInstead() {
  if (refusal.value === 'entry_not_latest') {
    const typed = amount.value === asSeen.value?.amount ? '' : amount.value;
    const said = note.value === (asSeen.value?.note ?? '') ? '' : note.value;
    anew.value = true;
    start();
    amount.value = typed;
    note.value = said;
  }
  refusal.value = undefined;
  await nextTick();
  sheet.value?.startOver();
}
/** The same after «Undo», once the sheet is gone: the account opens with the correction. */
const correctInstead = (made: BalanceEntryDto) => (e: unknown) =>
  e instanceof ApiError && e.code === HAS_SPENDS
    ? {
        label: t('accounts.balance.correct'),
        onClick: () =>
          void router.push({ path: `/accounts/${made.accountId}`, query: { correct: made.id } }),
      }
    : undefined;

/* A correction is refused for the Spends only over its date: they go by it. */
const DATE_CODES = new Set(['recorded_in_future', 'recorded_before_previous', HAS_SPENDS]);
const ARCHIVED = 'account_archived_meanwhile';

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
  if (busy.value) return;
  /* The second tap of a double one finds the next account's empty field. A typed amount is meant. */
  if (amount.value === '' && !amountInvalid.value && tooSoon()) return;
  if (!check()) return;
  const letGo = hold.take();
  if (!letGo) return;
  const here = hold.here();
  const sentFor = props.refused?.id;
  saved.value = undefined;
  changed.value = undefined;
  const noteValue = note.value.trim() || null;
  const details = {
    ...(dateTouched.value
      ? { recordedAt: fromLocalInputKeeping(recordedAt.value, draftAt.value) }
      : {}),
  };
  /*
   * Only a new balance is asked about the archive, an entry that is there is corrected.
   * One that is put right keeps its moment: its first try may be saved, and a repeat
   * of it must be the same request.
   */
  const activeAt = props.draft?.activeAt ?? (props.round ? new Date().toISOString() : undefined);
  try {
    // A write made with no network is parked on the device rather than lost, so
    // the sheet closes and says so instead of waiting for a connection.
    const input = { ...details, note: noteValue, amount: amount.value };
    const what = wordsFor(input.amount);
    const id = accountId.value;
    let tell: () => void;
    if (entry.value) {
      const seen = asSeen.value ?? entry.value;
      const patch = {
        ...details,
        ...(noteValue === seen.note ? {} : { note: noteValue }),
        ...(amount.value === seen.amount ? {} : { amount: amount.value }),
      };
      const outcome =
        Object.keys(patch).length > 0 && (await edit(accountId.value, seen.id, patch, seen));
      tell = () => {
        if (outcome === 'parked') untilNextSheet(toast(t('offline.saved')));
        else announce(t('pending.saved'));
      };
    } else {
      const made = await record(id, activeAt ? { ...input, activeAt } : input);
      if (
        here() &&
        props.open &&
        !props.closing &&
        !amountsHidden() &&
        !props.draft &&
        !props.refused &&
        account.value &&
        canAsk(made, accounts.value)
      ) {
        // A missing file or list must never turn a saved balance into a failed write.
        const target = account.value;
        try {
          // Neither a slow chunk nor the first budget read should hold the receipt.
          // Let a late read finish for the cache, without opening another sheet.
          const question = import('./balance-questions').then(async (part) => ({
            sheet: part.BalanceDistribution,
            offer: await part.offer(client, api, target, made),
          }));
          let timer: ReturnType<typeof setTimeout> | undefined;
          const ready = await Promise.race([
            question,
            new Promise<null>((resolve) => {
              timer = setTimeout(() => resolve(null), 2000);
            }),
          ]).finally(() => clearTimeout(timer));
          if (ready?.offer && here() && props.open && !amountsHidden()) {
            DistributionSheet.value = ready.sheet;
            questions.push(ready.offer);
          }
        } catch {
          // The usual confirmation below still offers Undo.
        }
      }
      const recorded: Recorded =
        made === 'parked'
          ? { parked: true, what }
          : { parked: false, what, undo: undoOf(made), instead: correctInstead(made) };
      /* Told in the sheet for as long as it is open, and in a toast once the round is over. */
      tell = () =>
        props.round && props.open ? last.tell(recorded, () => undoRound(id)) : written(recorded);
    }
    hold.done();
    /* The sheet is not on its way out: the next account needs the button. */
    if (props.round) letGo();
    emit('saved', sentFor);
    if (props.round) {
      tell();
      if (here()) emit('next', finish);
      return;
    }
    if (here() && props.open && finish()) return;
    if (here()) emit('update:open', false);
    tell();
  } catch (e) {
    letGo();
    if (hold.leftWith(e)) return;
    if (e instanceof SavedBeforeError) {
      askedOf = sentFor;
      saved.value = e;
      return;
    }
    if (e instanceof RecordChangedError) changed.value = e;
    else if (e instanceof ApiError && DATE_CODES.has(e.code)) dateRefusal.value = e;
    else if (e instanceof ApiError && e.code === ARCHIVED) refusedArchived.value = true;
    else if (entry.value && here() && saysInstead(e)) return;
    else hold.told(toast(() => t(errorKeyFor(e, 'accounts.balance.failed'))));
  }
}
/**
 * Changed elsewhere since the sheet was opened. The sheet starts anew from the
 * record as it was shown just now, with what goes over it, and is sent again.
 */
function settle({ now }: RecordChangedError, over: object) {
  fill(now as unknown as BalanceEntryDto, over);
  void submit();
}
function fill(current: BalanceEntryDto, over: object) {
  const next = { ...current, ...over };
  asSeen.value = current;
  amount.value = next.amount;
  note.value = next.note ?? '';
  recordedAt.value = toLocalInput(next.recordedAt);
  dateTouched.value = 'recordedAt' in over;
}
/** The entry does not say what currency its account is kept in, nor how it is called. */
const says: Say = (field, of) => {
  if (field === 'accountId') return account.value?.name;
  return field === 'amount' ? { value: String(of.amount), code: code.value } : undefined;
};
/**
 * What is on the account is what it was: written down again, as of now. Without
 * a network there is nobody to ask, and it is parked like any other balance.
 */
async function unchanged() {
  if (busy.value || heldBy.value || checking.value || tooSoon() || !revealFirst()) return;
  const seen = before.value;
  if (seen === null) return;
  if (onlineManager.isOnline() && !(await stillThere(seen))) return;
  amount.value = seen;
  await submit();
}
async function stillThere(seen: string): Promise<boolean> {
  const mine = Symbol('check');
  checked.value = undefined;
  checking.value = mine;
  try {
    const now = await balanceNow(accountId.value);
    if (checking.value !== mine) return false;
    /* An account that is gone or in the archive is told of by the button. */
    if (now?.archivedAt) return false;
    if (now && !sameBalance(seen, now.balance)) checked.value = 'moved';
    return now !== undefined && checked.value === undefined;
  } catch {
    if (checking.value === mine) checked.value = 'unknown';
    return false;
  } finally {
    if (checking.value === mine) checking.value = undefined;
  }
}
/** While amounts are hidden it is not said that the balance is another one. */
const checkSays = computed(() => {
  if (checking.value) return t('accounts.old.checking');
  if (checked.value === 'unknown') return t('accounts.old.unknown');
  return checked.value === 'moved' && !amountsHidden() ? t('accounts.old.moved') : '';
});
function undoLast(event: MouseEvent) {
  /* It moves balances too: whether this one has changed is asked again after it. */
  giveUpCheck();
  void last.undo();
  /* The button goes; from the keyboard the person is left in the amount. */
  if (event.detail === 0) sheet.value?.resumeAmount();
}
function skip() {
  if (!busy.value && !tooSoon()) emit('next', finish);
}
const deleting = ref(false);
async function del(entry: BalanceEntryDto) {
  const here = hold.here();
  deleting.value = true;
  const answered = hold.wait();
  try {
    const outcome = await remove(entry);
    if (here()) emit('update:open', false);
    if (outcome === 'parked') untilNextSheet(toast(t('offline.deleted')));
    else announce(t('pending.deleted'));
  } catch (e) {
    if (props.open && here() && question.askAgain(e)) {
      const seen = asSeen.value;
      const typed =
        dateTouched.value || amount.value !== seen?.amount || note.value !== (seen.note ?? '');
      /* Under the question is the entry as it is now, unless the person has begun to correct it. */
      if (!typed && question.about.value) fill(question.about.value, {});
    } else if (!here() || !saysInstead(e))
      toast(() => t(queuedDeleteErrorKeyFor(e)), staysFor(queuedDeleteErrorKeyFor(e)));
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
  <RecordBalanceSheet
    v-if="correction && props.open"
    v-bind="correction"
    open
    @update:open="emit('update:open', $event)"
  />
  <DistributionSheet
    v-else-if="currentQuestion && props.open"
    :key="currentQuestion.entry.id"
    :question="currentQuestion"
    :position="step + 1"
    :count="questions.length"
    @next="advance"
    @close="emit('update:open', false)"
    @correct="correction = $event"
  />
  <QuickActionSheet
    v-else
    ref="sheet"
    :open="props.open"
    :title="entry ? t('accounts.balance.editTitle') : t('accounts.balance.title')"
    :description="description"
    :types="props.types"
    :type="props.type"
    :type-label="t('quick.type')"
    :awaiting-account="awaitingAccount"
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
    :busy="writing"
    :busy-label="t(entry ? 'pending.saving' : 'pending.recording')"
    :waits="last.undoing.value || deleting || (choosing && accountsState === 'loading')"
    :held-by="heldBy"
    :enter-saves="props.round"
    data-testid="balance-form"
    @update:open="emit('update:open', $event)"
    @update:type="emit('update:type', $event)"
    @amount-invalid-change="amountInvalid = $event"
    @update:amount="amount = $event"
    @confirm="submit"
  >
    <!--
      In a round the account changes by itself, so its name is the thing to look
      at. While amounts are hidden the age is not said, as in every list: «not
      updated yet» tells that there is no balance.
    -->
    <template v-if="props.round" #description>
      <span class="flex flex-wrap items-baseline gap-x-2">
        <span class="text-ink min-w-0 text-base font-medium break-words" data-testid="balance-of">{{
          account?.name
        }}</span>
        <span v-if="age && !amountsHidden()" data-testid="balance-age">{{ age }}</span>
      </span>
    </template>
    <template v-if="choosing && !nothingToChoose" #accounts>
      <p role="status" class="sr-only" data-testid="balance-fields-ready">
        {{ !listOpen && account ? t('accounts.balance.fieldsReady', { name: account.name }) : '' }}
      </p>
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
        :accounts="accounts"
        :model-value="accountId"
        :error="lost ?? errors.account"
        @update:model-value="pick"
      />
      <FieldRow
        v-else
        :label="t('accounts.balance.account')"
        :value="account.name"
        :error="lost"
        class="gap-[12px] py-[8px] [&_[data-slot=row-chevron]]:size-[20px]"
        data-testid="balance-account"
        @open="pickAnother"
      />
    </template>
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
        class="text-muted-foreground -mt-2 mb-1 flex flex-wrap items-baseline justify-between gap-x-3 pr-1 text-sm"
        :class="props.round ? 'min-h-11' : 'min-h-6'"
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
        <!--
          In the place where the change will be: as long as nothing is typed, the
          answer may be that there is none. The press leaves the cursor in the
          amount, so the phone's keys stay up for the next account.
        -->
        <Button
          v-if="props.round && amount === '' && !amountInvalid"
          type="button"
          variant="outline"
          class="text-ink h-auto min-h-11 rounded-full px-3 whitespace-normal"
          :class="heldBy && 'opacity-50'"
          :aria-label="t('accounts.old.unchangedLabel')"
          :disabled="busy"
          :aria-disabled="heldBy ? 'true' : undefined"
          :pending="checking !== undefined"
          :pending-label="t('accounts.old.checking')"
          reserve
          data-testid="balance-unchanged"
          @mousedown.prevent
          @click="unchanged"
        >
          {{ t('accounts.old.unchanged') }}
        </Button>
      </p>
      <p
        v-if="props.round"
        role="status"
        class="text-ink text-sm"
        :class="checked && checkSays ? 'mb-1' : 'sr-only'"
        data-testid="balance-check"
      >
        {{ checkSays }}
      </p>
      <p v-if="props.round" role="status" class="sr-only" data-testid="balance-next">
        {{ announced }}
      </p>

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

    <template v-if="props.round" #above>
      <RecordedLine :line="last" :disabled="busy" @undo="undoLast">
        {{ t('accounts.old.leave') }}
      </RecordedLine>
    </template>
    <template v-if="props.round" #beside>
      <Button
        type="button"
        variant="ghost"
        size="lg"
        class="h-auto min-h-12 px-4 py-2 whitespace-normal"
        :disabled="busy"
        data-testid="balance-skip"
        @mousedown.prevent
        @click="skip"
      >
        {{ t('accounts.old.skip') }}
      </Button>
    </template>

    <div v-if="entry" class="border-border/60 grid gap-2 border-t pt-3">
      <template v-if="refusal">
        <p role="alert" class="text-ink text-sm" data-testid="balance-refused">
          {{ t(refusal === HAS_SPENDS ? 'errors.balanceHasSpends' : 'errors.entryNotLatest') }}
        </p>
        <Button
          ref="instead"
          type="button"
          variant="outline"
          class="h-auto min-h-11 whitespace-normal"
          :disabled="busy"
          data-testid="balance-instead"
          @click="goInstead"
        >
          {{ t(refusal === HAS_SPENDS ? 'accounts.balance.correct' : 'accounts.balance.anew') }}
        </Button>
      </template>
      <Button
        v-else
        type="button"
        variant="ghost"
        class="text-destructive min-h-11"
        :disabled="busy"
        :pending="deleting"
        :pending-label="t('pending.deleting')"
        data-testid="balance-delete"
        @click="question.ask(asSeen ?? entry)"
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
    <ChangedElsewhere
      :failure="changed"
      :say="says"
      @mine="settle($event, $event.mine)"
      @theirs="settle($event, $event.rest)"
    />
  </QuickActionSheet>

  <DeleteQuestion
    v-if="entry"
    :question="question"
    :title="t('accounts.balance.deleteTitle')"
    :body="t('accounts.balance.deleteBody')"
    :confirm="t('accounts.balance.delete')"
    :cancel="t('accounts.balance.cancel')"
    :names="['amount', 'accountId', 'recordedAt']"
    :say="says"
    testid="balance-delete"
    @confirm="del"
  />
</template>
