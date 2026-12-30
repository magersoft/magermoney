/**
 * What the list of unsaved writes says about one: what kind of write it was,
 * what it was about, how much, when it was made, why it was not saved, and what
 * the person can do with it. Pure: the screen hands in the accounts and
 * sources it has.
 *
 * The variables come out of IndexedDB, possibly from an earlier release, so
 * they are read field by field rather than trusted to a type: a write missing
 * a field is told by its kind alone, never thrown on.
 */
import type { MutationKey } from '@tanstack/vue-query';
import {
  CreateInflowInputSchema,
  CreateSpendInputSchema,
  CreateTransferInputSchema,
  InflowDtoSchema,
  RecordBalanceInputSchema,
  UpdateInflowInputSchema,
  type CreateInflowInput,
  type CreateSpendInput,
  type CreateTransferInput,
  type InflowDto,
  type MovedBy,
  type RecordBalanceInput,
  type UpdateInflowInput,
} from '@magermoney/contracts';
import {
  DELETE_BALANCE_KEY,
  EDIT_BALANCE_KEY,
  formEdit,
  RECORD_BALANCE_KEY,
  UPDATE_ACCOUNT_KEY,
} from '@/modules/accounts/offline';
import {
  PAYDAY_KEY,
  CREATE_INFLOW_KEY,
  DELETE_INFLOW_KEY,
  UPDATE_INFLOW_KEY,
} from '@/modules/income/offline';
import { CREATE_SPEND_KEY } from '@/modules/spends/offline';
import { UPDATE_PROFILE_KEY } from '@/modules/profile/offline';
import {
  CREATE_TRANSFER_KEY,
  DELETE_TRANSFER_KEY,
  UPDATE_TRANSFER_KEY,
} from '@/modules/transfers/offline';
import { errorKeyForCode } from '@/shared/api/error-messages';
import type { MovedAnswer, UnsavedWrite } from '@/shared/api/unsaved-writes';
import { localDay } from '@/shared/dates/today';
import type { Changed, Say } from '@/shared/forms';

export type UnsavedKind =
  | 'balance-record'
  | 'balance-edit'
  | 'balance-delete'
  | 'account-update'
  | 'spend-create'
  | 'transfer-create'
  | 'transfer-update'
  | 'transfer-delete'
  | 'payday'
  | 'inflow-create'
  | 'inflow-update'
  | 'inflow-delete'
  | 'profile-update'
  /** A write this release has no code for: it can only be let go. */
  | 'unknown';

/** The form a refused write is put right in, and what it opens with; an account's form reads the write itself. */
export type UnsavedFix =
  | { form: 'account'; accountId: string }
  | { form: 'balance'; accountId: string; draft: RecordBalanceInput; key: string | undefined }
  | { form: 'spend'; draft: CreateSpendInput; key: string | undefined }
  | { form: 'transfer'; draft: CreateTransferInput; key: string | undefined }
  | { form: 'inflow'; draft: CreateInflowInput; key: string | undefined }
  /** An edit of an inflow that went to another account since: what reached it is entered again. */
  | { form: 'inflow-edit'; inflow: InflowDto; over: UpdateInflowInput; key: undefined };

interface Shown {
  value: string;
  currency: string;
}

/** One operation of a question, in the words the person knows it by. */
export interface MovedOperation {
  key: string;
  /** The other account of a transfer, the source of an inflow, the account a balance was entered on. */
  name: string | null;
  /** When it reached the server; null when that is not known any more. */
  cameAt: string | null;
  /** The day it is dated by, where that is another one. */
  day: string | null;
  amount: Shown;
  /** What the sign and the colour of the amount are to be. */
  of: 'transfer' | 'inflow' | 'balance';
  /** What this account would hold with the write in question, in the words of `withKey`. */
  with: Shown | null;
}

/**
 * The question of a write that came late over a balance (ADR 0008): what the person wrote,
 * what has come since, and what they can say to it. Nothing of it is shown while amounts
 * are hidden, not even how many operations there are.
 */
export interface MovedQuestion {
  /** What they wrote and when; the words hold the number they typed, if it was one. */
  lead: string;
  typed: Shown | null;
  operations: MovedOperation[];
  withKey: string;
  /** How many more operations there are than are named. */
  more: number;
  /** What is on the account now, where no other number can be worked out. */
  now: Shown | null;
  /** The question itself; it agrees with the number of operations. */
  ask: string;
  /** The other Account of a Transfer, whose balance nobody has written anew. */
  other: string | null;
  /** The answers, «yes» first. To let the write go is one of them where that is what «yes» means. */
  choices: { answer: MovedAnswer | 'dismiss'; key: string; amount: Shown | null }[];
  /** The way to enter the balance anew, where the app has no number to offer. */
  enter: UnsavedFix | null;
  /** To let it go without an answer; null where that is an answer. */
  drop: string | null;
}

export interface UnsavedRow {
  id: string;
  kind: UnsavedKind;
  /** What it was about, by the names the person gave: an account, two accounts, a source. */
  subject: string | null;
  /** What it was about is no longer there: the reason it was refused, more often than not. */
  subjectGone: boolean;
  /** Only with a currency to show it in; a bare number would not say whose money it was. */
  amount: { value: string; currency: string } | null;
  madeAt: number;
  /**
   * The i18n key that says why; `null` when the server could not find what
   * `subjectGone` already says is gone, so the card does not say it twice.
   */
  reasonKey: string | null;
  /** The record was changed elsewhere: what is in it now and what this write has for it, to choose from. */
  changed?: Changed & { say: Say; rest: boolean; deletion: boolean };
  /** The balance it is about has moved meanwhile: what to choose from. */
  moved?: MovedQuestion;
  canRetry: boolean;
  /**
   * Creates, and an edit made in an account's form: what it holds is still on
   * the account's screen. A correction or a deletion in a journal is about a
   * row the person no longer sees as it was. And not when the answer was lost
   * on the way, or the device changed hands meanwhile: the write may be in the
   * journal already, and only sending it again under its own key cannot make it
   * twice.
   */
  fix: UnsavedFix | null;
}

interface Named {
  id: string;
  name: string;
  currency: string;
}
/**
 * A list as the screen has it, and what is known to be gone from it. The list is
 * saved on the device and may be an old one, or not here at all: what it lacks is
 * gone only when the server has said so (`useNamedRecords`).
 */
export interface UnsavedLookup {
  list: readonly Named[];
  gone: (id: string) => boolean;
}
export interface UnsavedLookups {
  accounts: UnsavedLookup;
  sources: UnsavedLookup;
  goals?: readonly { id: string; name: string }[];
}

const KINDS: [MutationKey, UnsavedKind][] = [
  [RECORD_BALANCE_KEY, 'balance-record'],
  [EDIT_BALANCE_KEY, 'balance-edit'],
  [DELETE_BALANCE_KEY, 'balance-delete'],
  [UPDATE_ACCOUNT_KEY, 'account-update'],
  [CREATE_SPEND_KEY, 'spend-create'],
  [CREATE_TRANSFER_KEY, 'transfer-create'],
  [UPDATE_TRANSFER_KEY, 'transfer-update'],
  [DELETE_TRANSFER_KEY, 'transfer-delete'],
  [PAYDAY_KEY, 'payday'],
  [CREATE_INFLOW_KEY, 'inflow-create'],
  [UPDATE_INFLOW_KEY, 'inflow-update'],
  [DELETE_INFLOW_KEY, 'inflow-delete'],
  [UPDATE_PROFILE_KEY, 'profile-update'],
];

/** The client's own codes, for failures that are not one of the API's answers. */
const REASONS: Record<string, string> = {
  NOT_FOUND: 'unsaved.reason.notFound',
  record_gone: 'unsaved.reason.notFound',
  unreplayable: 'unsaved.reason.unreplayable',
  unsent_row: 'unsaved.reason.unsentRow',
  network: 'unsaved.reason.network',
  expired: 'unsaved.reason.expired',
  owner_changed: 'unsaved.reason.ownerChanged',
  /* It was put right and saved, with the answer lost: what the list holds is the older of the two. */
  idempotency_key_reused: 'unsaved.reason.savedOtherwise',
};

const sameKey = (a: MutationKey, b: MutationKey) =>
  a.length === b.length && a.every((part, i) => part === b[i]);
const kindOf = (key: MutationKey): UnsavedKind =>
  KINDS.find(([known]) => sameKey(known, key))?.[1] ?? 'unknown';

const field = (from: unknown, name: string): unknown =>
  typeof from === 'object' && from !== null ? (from as Record<string, unknown>)[name] : undefined;
const text = (from: unknown, name: string): string | undefined => {
  const value = field(from, name);
  return typeof value === 'string' ? value : undefined;
};

/** The named things a write is about, by id, or why they cannot be named. */
function named({ list, gone }: UnsavedLookup, ids: (string | undefined)[]) {
  const found = ids.map((id) => list.find((x) => x.id === id));
  if (found.every((x) => x !== undefined))
    return { found, subject: found.map((x) => x.name).join(' → '), subjectGone: false };
  const known = ids.every((id) => id !== undefined);
  return { found, subject: null, subjectGone: known && ids.some((id) => gone(id)) };
}

/** The accounts and the sources these writes name, for whoever has to find out what they are. */
export function namedBy(writes: readonly UnsavedWrite[]): {
  accounts: string[];
  sources: string[];
} {
  const accounts = new Set<string>();
  const sources = new Set<string>();
  for (const { mutationKey, variables, changed, moved } of writes) {
    const kind = kindOf(mutationKey);
    const input = field(variables, 'input');
    const ids =
      kind === 'transfer-create'
        ? [text(input, 'fromAccountId'), text(input, 'toAccountId')]
        : [accountOf(kind, variables)];
    for (const id of ids) if (id) accounts.add(id);
    for (const id of accountsIn(changed?.now)) accounts.add(id);
    for (const { accountId } of moved ?? []) accounts.add(accountId);
    const source =
      kind === 'payday'
        ? text(variables, 'id')
        : text(kind === 'inflow-create' ? input : changed?.now, 'incomeSourceId');
    if (source) sources.add(source);
  }
  return { accounts: [...accounts], sources: [...sources] };
}

/** The accounts a record in a journal names. */
const accountsIn = (record: unknown): string[] =>
  ['accountId', 'fromAccountId', 'toAccountId'].flatMap((name) => text(record, name) ?? []);

/** What a record does not say of its own values: the name of an account, and what it is kept in. */
const sayBy =
  ({ accounts, goals }: UnsavedLookups): Say =>
  (name, of) => {
    if (name === 'goalIds' || name === 'goalId') {
      const ids = Array.isArray(of[name]) ? of[name] : [of[name]];
      const names = ids.map((id) => goals?.find((g) => g.id === id)?.name);
      return names.length && names.every(Boolean) ? names.join(', ') : undefined;
    }
    const at = (idIn: string) => accounts.list.find((a) => a.id === of[idIn]);
    if (name === 'accountId') {
      const account = at('accountId');
      return account && `${account.name} · ${account.currency}`;
    }
    const kept = {
      /* An inflow names its currency itself, a balance is in its account's. */
      amount: 'currency' in of ? undefined : at('accountId'),
      creditedAmount: at('accountId'),
      amountSent: at('fromAccountId'),
      amountReceived: at('toAccountId'),
      fee: at('fromAccountId'),
    }[name];
    const value = text(of, name);
    return kept && value !== undefined ? { value, code: kept.currency } : undefined;
  };

/** The one account a write in a journal, or an edit of the account itself, is about. */
function accountOf(kind: UnsavedKind, vars: unknown): string | undefined {
  if (kind === 'spend-create') return text(field(vars, 'input'), 'accountId');
  if (kind === 'balance-record' || kind === 'account-update') return text(vars, 'id');
  return kind === 'balance-edit' || kind === 'balance-delete' ? text(vars, 'accountId') : undefined;
}

const amountIn = (value: string | undefined, currency: string | undefined) =>
  value !== undefined && currency !== undefined ? { value, currency } : null;

/** What a form opens with: the stored input as its contract reads it, nothing else, or nothing. */
function draftOf<T>(
  schema: { safeParse: (v: unknown) => { success: boolean; data?: T } },
  input: unknown,
) {
  const parsed = schema.safeParse(input);
  return parsed.success ? (parsed.data as T) : undefined;
}

export function describeUnsaved(write: UnsavedWrite, lookups: UnsavedLookups): UnsavedRow {
  const row = askMoved(write, describeWrite(write, lookups), lookups);
  /* That the account is gone is said already. */
  const said = row.subjectGone && row.reasonKey === 'unsaved.reason.notFound';
  return said ? { ...row, reasonKey: null } : row;
}

/** What each write that asks says of itself, and why it was refused while amounts are hidden. */
const MOVED: Partial<
  Record<
    UnsavedKind,
    { why: string; words: Pick<MovedQuestion, 'lead' | 'withKey' | 'ask' | 'choices' | 'drop'> }
  >
> = {
  'balance-record': {
    why: 'unsaved.moved.balance',
    words: {
      lead: 'unsaved.moved.typedBalance',
      withKey: '',
      ask: 'unsaved.moved.askBalance',
      choices: [
        { answer: 'typed', key: 'unsaved.moved.yesTyped', amount: null },
        { answer: 'together', key: 'unsaved.moved.noTogether', amount: null },
      ],
      drop: 'unsaved.moved.drop',
    },
  },
  'transfer-create': {
    why: 'unsaved.moved.transfer',
    words: {
      lead: 'unsaved.moved.typedTransfer',
      withKey: 'unsaved.moved.withTransfer',
      ask: 'unsaved.moved.askTransfer',
      choices: [
        { answer: 'dismiss', key: 'unsaved.moved.yesTransfer', amount: null },
        { answer: 'typed', key: 'unsaved.moved.noTransfer', amount: null },
      ],
      drop: null,
    },
  },
  'inflow-create': {
    why: 'unsaved.moved.inflow',
    words: {
      lead: 'unsaved.moved.typedInflow',
      withKey: 'unsaved.moved.withInflow',
      ask: 'unsaved.moved.askInflow',
      choices: [
        { answer: 'apart', key: 'unsaved.moved.yesInflow', amount: null },
        { answer: 'typed', key: 'unsaved.moved.noInflow', amount: null },
      ],
      drop: 'unsaved.moved.drop',
    },
  },
};

const operationKey = ({ kind, edited, amount, name }: MovedBy): string => {
  if (kind === 'balance') return 'unsaved.moved.op.balance';
  const what =
    kind === 'inflow' ? 'inflow' : !name ? 'transfer' : amount.startsWith('-') ? 'to' : 'from';
  return `unsaved.moved.${edited ? 'edited' : 'op'}.${what}`;
};
/** The day of an operation, when it was put down on another one. */
const otherDay = ({ cameAt, recordedAt, receivedOn }: MovedBy): string | null => {
  const day = receivedOn ?? localDay(recordedAt);
  return day === localDay(cameAt) ? null : day;
};
const operationOf = (by: MovedBy, currency: string): MovedOperation => ({
  key: operationKey(by),
  name: by.name,
  cameAt: by.cameAt,
  day: otherDay(by),
  amount: { value: by.amount, currency },
  of: by.kind,
  with: null,
});

/** Adds the question to a write refused over a balance. Without a currency there are no numbers to ask with. */
function askMoved(write: UnsavedWrite, row: UnsavedRow, { accounts }: UnsavedLookups): UnsavedRow {
  const known = MOVED[row.kind];
  const moved = write.moved ?? [];
  if (!known || moved.length === 0) return row;
  const { why, words } = known;
  const asked = { ...row, reasonKey: why, canRetry: false, fix: null };
  const of = moved.flatMap((m) => {
    const account = accounts.list.find((a) => a.id === m.accountId);
    return account ? [{ ...m, account }] : [];
  });
  if (of.length < moved.length) return asked;
  const input = field(write.variables, 'input');

  if (row.kind === 'balance-record') {
    const { balance, together, account, since, more } = of[0]!;
    const { currency } = account;
    const typed = amountIn(text(input, 'amount'), currency);
    if (!typed) return asked;
    const question = { ...words, typed, operations: since.map((s) => operationOf(s, currency)) };
    if (together !== null) {
      const amounts = {
        typed,
        together: { value: together, currency },
        apart: null,
        dismiss: null,
      };
      return {
        ...asked,
        moved: {
          ...question,
          more,
          now: null,
          other: null,
          enter: null,
          choices: words.choices.map((c) => ({ ...c, amount: amounts[c.answer] })),
        },
      };
    }
    /* The form opens with their number, as of now: whatever day was typed, it is asked about today. */
    const draft = draftOf<RecordBalanceInput>(RecordBalanceInputSchema, input);
    delete draft?.recordedAt;
    const key = text(write.variables, 'idempotencyKey');
    return {
      ...asked,
      reasonKey: 'unsaved.moved.balanceAnew',
      moved: {
        ...question,
        lead: !since.length
          ? 'unsaved.moved.typedBalanceOnly'
          : since.some((s) => s.edited)
            ? 'unsaved.moved.typedBalanceChanged'
            : words.lead,
        more,
        now: { value: balance, currency },
        ask: 'unsaved.moved.askStill',
        other: null,
        choices: [{ ...words.choices[0]!, amount: typed }],
        enter: draft ? { form: 'balance', accountId: account.id, draft, key } : null,
      },
    };
  }

  const touched = [text(input, 'fromAccountId'), text(input, 'toAccountId')];
  const apart = touched.find((id) => id && !moved.some((m) => m.accountId === id));
  return {
    ...asked,
    moved: {
      ...words,
      typed: null,
      /* The balance that stands there: the last one of those entered since. */
      operations: of.map(({ account: { name, currency }, balance, together, since: [last] }) => ({
        ...(last ? operationOf(last, currency) : { cameAt: null, day: null, of: 'balance' }),
        key: 'unsaved.moved.op.on',
        name,
        amount: { value: last?.amount ?? balance, currency },
        with: together === null ? null : { value: together, currency },
      })),
      more: 0,
      now: null,
      other: accounts.list.find((a) => a.id === apart)?.name ?? null,
      enter: null,
    },
  };
}

function describeWrite(write: UnsavedWrite, lookups: UnsavedLookups): UnsavedRow {
  const kind = kindOf(write.mutationKey);
  const vars = write.variables;
  const input = field(vars, 'input');
  const key = text(vars, 'idempotencyKey');
  const fixable = write.code !== 'network' && write.code !== 'owner_changed';
  const deletion = kind.endsWith('-delete');
  const row: UnsavedRow = {
    id: write.id,
    kind,
    subject: null,
    subjectGone: false,
    amount: null,
    madeAt: write.madeAt,
    reasonKey:
      deletion && write.changed
        ? 'errors.deleteChanged'
        : (REASONS[write.code] ?? errorKeyForCode(write.code, 'unsaved.reason.refused')),
    ...(write.changed
      ? {
          changed: {
            ...write.changed,
            say: sayBy(lookups),
            rest: Object.keys(write.changed.rest).length > 0,
            deletion,
          },
        }
      : {}),
    canRetry: kind !== 'unknown' && !write.changed?.again.length,
    fix: null,
  };

  switch (kind) {
    case 'balance-record':
    case 'balance-edit':
    case 'balance-delete':
    case 'account-update': {
      const { found, subject, subjectGone } = named(lookups.accounts, [accountOf(kind, vars)]);
      const account = found[0];
      const amount =
        kind === 'balance-delete' || kind === 'account-update' ? undefined : text(input, 'amount');
      const draft =
        kind === 'balance-record' && account && fixable
          ? draftOf<RecordBalanceInput>(RecordBalanceInputSchema, input)
          : undefined;
      /* The star and a goal's link write to an account too, and there is no form to put those right in. */
      const edited = kind === 'account-update' && account && fixable && formEdit(input);
      const fix = edited
        ? { form: 'account' as const, accountId: account.id }
        : account && draft
          ? { form: 'balance' as const, accountId: account.id, draft, key }
          : null;
      return {
        ...row,
        subject,
        subjectGone,
        /* Beside the one that is there now, in the rows below. */
        amount: write.changed ? null : amountIn(amount, account?.currency),
        fix,
      };
    }
    /* A correction or a deletion names nothing itself; the record it was refused over does. */
    case 'transfer-delete':
    case 'transfer-update': {
      const { subject } = named(lookups.accounts, accountsIn(write.changed?.now));
      return { ...row, subject: subject || null };
    }
    case 'payday': {
      const { subject, subjectGone } = named(lookups.sources, [text(vars, 'id')]);
      return { ...row, subject, subjectGone };
    }
    case 'inflow-delete':
    case 'inflow-update': {
      const { subject } = named(lookups.sources, [text(write.changed?.now, 'incomeSourceId')]);
      const { now, mine, again } = write.changed ?? {};
      const inflow = again?.length ? draftOf<InflowDto>(InflowDtoSchema, now) : undefined;
      const over = draftOf<UpdateInflowInput>(UpdateInflowInputSchema, mine);
      const fix =
        inflow && over ? { form: 'inflow-edit' as const, inflow, over, key: undefined } : null;
      return { ...row, subject, fix };
    }
    case 'spend-create': {
      const { subject, subjectGone } = named(lookups.accounts, [accountOf(kind, vars)]);
      // A refused balance can still have device ids here. A repair asks again over today's stamps.
      const draft =
        fixable && write.code !== 'unsent_row'
          ? draftOf<CreateSpendInput>(CreateSpendInputSchema, {
              ...(input as object),
              seen: { current: null, stated: null },
            })
          : undefined;
      const reasons: Record<string, string> = {
        spend_balance_changed: 'unsaved.reason.spendChanged',
        unsent_row: 'unsaved.reason.waitBalance',
        spends_read_only: 'unsaved.reason.readOnlySpend',
      };
      return {
        ...row,
        subject,
        subjectGone,
        amount: amountIn(text(input, 'amount'), text(input, 'currency')),
        reasonKey: reasons[write.code] ?? row.reasonKey,
        canRetry: write.code !== 'spend_balance_changed',
        fix: draft ? { form: 'spend', draft, key } : null,
      };
    }
    case 'transfer-create': {
      const from = text(input, 'fromAccountId');
      const to = text(input, 'toAccountId');
      const sent = text(input, 'amountSent');
      const { found, subject, subjectGone } = named(lookups.accounts, [from, to]);
      const draft = fixable
        ? draftOf<CreateTransferInput>(CreateTransferInputSchema, input)
        : undefined;
      const fix = draft ? { form: 'transfer' as const, draft, key } : null;
      return { ...row, subject, subjectGone, amount: amountIn(sent, found[0]?.currency), fix };
    }
    case 'inflow-create': {
      const sourceId = text(input, 'incomeSourceId');
      const amount = text(input, 'amount');
      const { found, subject, subjectGone } = named(lookups.sources, [sourceId]);
      const draft = fixable
        ? draftOf<CreateInflowInput>(CreateInflowInputSchema, input)
        : undefined;
      const fix = draft ? { form: 'inflow' as const, draft, key } : null;
      const currency = text(input, 'currency') ?? found[0]?.currency;
      return { ...row, subject, subjectGone, amount: amountIn(amount, currency), fix };
    }
    default:
      return row;
  }
}
