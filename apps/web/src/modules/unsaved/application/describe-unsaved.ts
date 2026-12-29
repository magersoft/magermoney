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
  CreateTransferInputSchema,
  InflowDtoSchema,
  RecordBalanceInputSchema,
  UpdateInflowInputSchema,
  type CreateInflowInput,
  type CreateTransferInput,
  type InflowDto,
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
import { CREATE_INFLOW_KEY, DELETE_INFLOW_KEY, UPDATE_INFLOW_KEY } from '@/modules/income/offline';
import { UPDATE_PROFILE_KEY } from '@/modules/profile/offline';
import {
  CREATE_TRANSFER_KEY,
  DELETE_TRANSFER_KEY,
  UPDATE_TRANSFER_KEY,
} from '@/modules/transfers/offline';
import { errorKeyForCode } from '@/shared/api/error-messages';
import type { MovedAnswer, UnsavedWrite } from '@/shared/api/unsaved-writes';
import type { Changed, Say } from '@/shared/forms';

export type UnsavedKind =
  | 'balance-record'
  | 'balance-edit'
  | 'balance-delete'
  | 'account-update'
  | 'transfer-create'
  | 'transfer-update'
  | 'transfer-delete'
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
  | { form: 'transfer'; draft: CreateTransferInput; key: string | undefined }
  | { form: 'inflow'; draft: CreateInflowInput; key: string | undefined }
  /** An edit of an inflow that went to another account since: what reached it is entered again. */
  | { form: 'inflow-edit'; inflow: InflowDto; over: UpdateInflowInput; key: undefined };

interface Shown {
  value: string;
  currency: string;
}

/**
 * The question of a write that came late over a balance (ADR 0008): the numbers to
 * choose from, in words, and what the person can say. Nothing of it is shown while
 * amounts are hidden.
 */
export interface MovedQuestion {
  /** One group for each Account; its name is said where the card does not say it. */
  groups: { account: string | null; rows: (Shown & { key: string })[] }[];
  /** The other Account of a Transfer, whose balance nobody has written anew. */
  other: string | null;
  choices: { answer: MovedAnswer; key: string; amount: Shown | null }[];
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
}

const KINDS: [MutationKey, UnsavedKind][] = [
  [RECORD_BALANCE_KEY, 'balance-record'],
  [EDIT_BALANCE_KEY, 'balance-edit'],
  [DELETE_BALANCE_KEY, 'balance-delete'],
  [UPDATE_ACCOUNT_KEY, 'account-update'],
  [CREATE_TRANSFER_KEY, 'transfer-create'],
  [UPDATE_TRANSFER_KEY, 'transfer-update'],
  [DELETE_TRANSFER_KEY, 'transfer-delete'],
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
    const source = text(kind === 'inflow-create' ? input : changed?.now, 'incomeSourceId');
    if (source) sources.add(source);
  }
  return { accounts: [...accounts], sources: [...sources] };
}

/** The accounts a record in a journal names. */
const accountsIn = (record: unknown): string[] =>
  ['accountId', 'fromAccountId', 'toAccountId'].flatMap((name) => text(record, name) ?? []);

/** What a record does not say of its own values: the name of an account, and what it is kept in. */
const sayBy =
  ({ accounts }: UnsavedLookups): Say =>
  (name, of) => {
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

/** The writes that ask, with why they do and what can be said to them. */
const MOVED: Partial<Record<UnsavedKind, { why: string; choices: [MovedAnswer, string][] }>> = {
  'balance-record': {
    why: 'unsaved.moved.balance',
    choices: [
      ['together', 'unsaved.moved.record'],
      ['typed', 'unsaved.moved.record'],
    ],
  },
  'transfer-create': {
    why: 'unsaved.moved.transfer',
    choices: [['typed', 'unsaved.moved.recordTransfer']],
  },
  'inflow-create': {
    why: 'unsaved.moved.inflow',
    choices: [
      ['typed', 'unsaved.moved.add'],
      ['apart', 'unsaved.moved.apart'],
    ],
  },
};

/** Adds the question to a write refused over a balance. Without a currency there are no numbers to ask with. */
function askMoved(write: UnsavedWrite, row: UnsavedRow, { accounts }: UnsavedLookups): UnsavedRow {
  const known = MOVED[row.kind];
  const moved = write.moved ?? [];
  if (!known || moved.length === 0) return row;
  const asked = { ...row, reasonKey: known.why, canRetry: false, fix: null };
  const of = moved.map((m) => ({ ...m, account: accounts.list.find((a) => a.id === m.accountId) }));
  if (of.some(({ account }) => !account)) return asked;

  if (row.kind === 'balance-record') {
    const [{ balance, together, account }] = of as [(typeof of)[number]];
    const typed = text(field(write.variables, 'input'), 'amount');
    if (typed === undefined) return asked;
    const { currency } = account!;
    const shown = { together, typed } as Record<string, string | null>;
    const rows = [
      { key: 'unsaved.moved.now', value: balance, currency },
      ...(together === null
        ? [{ key: 'unsaved.moved.typed', value: typed, currency }]
        : [
            { key: 'unsaved.moved.notCounted', value: together, currency },
            { key: 'unsaved.moved.counted', value: typed, currency },
          ]),
    ];
    return {
      ...asked,
      reasonKey: together === null ? 'unsaved.moved.balanceAnew' : known.why,
      moved: {
        groups: [{ account: null, rows }],
        other: null,
        choices: known.choices.flatMap(([answer, key]) => {
          const value = shown[answer];
          return value ? [{ answer, key, amount: { value, currency } }] : [];
        }),
      },
    };
  }

  const input = field(write.variables, 'input');
  const touched = [text(input, 'fromAccountId'), text(input, 'toAccountId')];
  const apart = touched.find((id) => id && !moved.some((m) => m.accountId === id));
  return {
    ...asked,
    moved: {
      groups: of.map(({ account, balance, together }) => ({
        account: account!.name,
        rows: [
          { key: 'unsaved.moved.now', value: balance, currency: account!.currency },
          ...(together === null
            ? []
            : [{ key: 'unsaved.moved.with', value: together, currency: account!.currency }]),
        ],
      })),
      other: accounts.list.find((a) => a.id === apart)?.name ?? null,
      choices: known.choices.map(([answer, key]) => ({ answer, key, amount: null })),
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
