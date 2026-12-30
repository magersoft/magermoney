import { shallowRef, type Ref } from 'vue';
import { onAccountChange } from '@/shared/cache/client-caches';

/** What was being written, as the person calls it: `write.kind` has the words. */
export type WriteKind =
  | 'account'
  | 'asset'
  | 'balance'
  | 'budget'
  | 'currency'
  | 'expense'
  | 'spend'
  | 'goal'
  | 'inflow'
  | 'month'
  | 'profile'
  | 'rate'
  | 'record'
  | 'source'
  | 'spend'
  | 'transfer'
  | 'valuation';

const KINDS: [RegExp, WriteKind][] = [
  /* The lists of them are kept under the accounts. */
  [/^\/(accounts\/)?spends/, 'spend'],
  [/^\/accounts\/[^/]+\/balances|^\/balances/, 'balance'],
  [/^\/accounts/, 'account'],
  [/^\/assets\/[^/]+\/valuations|^\/valuations/, 'valuation'],
  [/^\/assets/, 'asset'],
  [/^\/budgets/, 'budget'],
  [/^\/expenses/, 'expense'],
  [/^\/spends/, 'spend'],
  [/^\/goals/, 'goal'],
  [/^\/income-sources/, 'source'],
  [/^\/inflows/, 'inflow'],
  [/^\/me\/currencies/, 'currency'],
  [/^\/me/, 'profile'],
  [/^\/rates/, 'rate'],
  [/^\/snapshots/, 'month'],
  [/^\/transfers/, 'transfer'],
];
export const kindOf = (path: string): WriteKind =>
  KINDS.find(([at]) => at.test(path))?.[1] ?? 'record';

/**
 * How a write ended with no form to say it: the form was told that nobody knows,
 * or the person had left it before the answer. So the app does (`useWriteWords`).
 */
export interface LateAnswer {
  kind: WriteKind;
  /** It was to delete the record, and is told as that. */
  deletes?: boolean;
  /** It is written, but newer values were sent since, and it may lie over them. */
  overtook?: boolean;
  /** It is saved, and its list could not be read since: nobody here can show it, until this turns false. The notice then only says that it is saved. */
  unlisted?: Readonly<Ref<boolean>>;
  /** What the server has answered. Two that tell of one answer tell of one save. Never shown. */
  answer?: unknown;
  /** The address of what was written over, for one record to be told of once. Never shown. */
  record?: string;
  /** It is written into a month that was closed, and has changed its result: `YYYY-MM`. */
  closedMonth?: string;
  /** Why it is not saved, or not known to be; without it, it is. */
  failure?: unknown;
}

/** All that nobody has told yet, in the order they came: more than one while the app is locked. */
export const lateAnswers = shallowRef<readonly LateAnswer[]>([]);

export function tellLate(answer: LateAnswer): void {
  lateAnswers.value = [...lateAnswers.value, answer];
}

let account = 0;
onAccountChange(() => {
  account += 1;
  lateAnswers.value = [];
});

/** For a write made now: tells how it ended, unless somebody else is here by then. */
export function tellsLate(
  kind: WriteKind,
  deletes = false,
): (failure?: unknown, answer?: unknown) => void {
  const from = account;
  return (failure, answer) => {
    if (from === account) tellLate({ kind, deletes, failure, answer });
  };
}

/**
 * Whether the app has told by itself that this very answer is saved: a list that could not
 * be read has to be explained, and only the app does. What wrote it says nothing more then.
 */
const toldOf = new WeakSet<object>();
export const isTold = (answer: unknown): boolean =>
  typeof answer === 'object' && answer !== null && toldOf.has(answer);

/** The same for a record that is saved and that its list does not show yet (`reread`). */
export function tellsUnlisted(
  kind: WriteKind,
  answer: unknown,
): (unlisted: Readonly<Ref<boolean>>) => void {
  const from = account;
  return (unlisted) => {
    if (from !== account) return;
    if (typeof answer === 'object' && answer !== null) toldOf.add(answer);
    tellLate({ kind, unlisted, answer });
  };
}

const read = (body: unknown): Record<string, unknown> => {
  try {
    const parsed: unknown = JSON.parse(body as string);
    return typeof parsed === 'object' && parsed !== null ? (parsed as Record<string, unknown>) : {};
  } catch {
    return {};
  }
};

/** Goals and assets are deleted by a stamp, and keep their rows. */
export const isDeletion = (method: string, body: unknown): boolean =>
  method === 'DELETE' || (method === 'PATCH' && typeof read(body).archivedAt === 'string');

/** What a request names its record by where its address does not: a rate, by its day. */
const NAMES = ['base', 'date'];

/**
 * Whether a change could undo newer ones by landing after them: it sets a field
 * that they have set to something else. The same change sent again undoes nothing,
 * and neither does one of other fields.
 */
export function undoes(method: string, body: unknown, later: readonly unknown[]): boolean {
  if (!['PATCH', 'PUT'].includes(method) || isDeletion(method, body)) return false;
  const mine = read(body);
  const same = (theirs: Record<string, unknown>) =>
    method !== 'PUT' || NAMES.every((name) => theirs[name] === mine[name]);
  const now: Record<string, unknown> = Object.assign({}, ...later.map(read).filter(same));
  return Object.keys(mine).some(
    (field) => field in now && JSON.stringify(now[field]) !== JSON.stringify(mine[field]),
  );
}
