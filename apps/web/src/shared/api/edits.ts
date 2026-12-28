import { NO_RECORD, RECORD_CHANGED, RECORD_VERSION_HEADER } from '@magermoney/contracts';
import { sameValue } from '@magermoney/domain';
import { onAccountChange } from '@/shared/cache/client-caches';
import { ApiError, isUnanswered } from './client';

/**
 * A change of a record says which version of it the person saw, and the server
 * refuses one made over another version, so that a late change never lies over a
 * newer one (ADR 0031). Most refusals need nobody: this settles them by the
 * fields, and only a value somebody else has changed is asked about.
 */

type Fields = Record<string, unknown>;

/** What an edit was made over. Kept with a write parked on the device: it must stay plain JSON. */
export interface EditStamp {
  /** Which record: `goals/<id>`. */
  record: string;
  /** When it was made; no two of one tab share it. */
  at: number;
  /** The version the person saw. */
  base: string;
  /**
   * The fields it changes, as the person saw them, and then as each of their own
   * earlier edits leaves them. A record that reads as one of these has not been
   * changed by anybody else.
   */
  known: Fields[];
}

/** A record as it was in front of the person. No version: it came from a server that has none. */
export type SeenRecord = object & { version?: string | undefined };

/** Fields that are one answer: an amount is never written into a currency it was not seen in. */
const TOGETHER: readonly (readonly string[])[] = [
  ['amount', 'currency'],
  ['targetAmount', 'currency'],
  ['monthlyLimit', 'currency'],
  ['grossAmount', 'currency'],
  ['purchasePrice', 'currency'],
  ['amountSent', 'amountReceived'],
  ['amount', 'accountId', 'creditedAmount'],
  ['reportingCurrencies', 'defaultCurrency'],
  ['kind', 'cardType'],
  ['categoryId', 'categoryName'],
  ['period', 'billingDay', 'billingMonth'],
];
const mates = (field: string): string[] => [
  ...new Set([field, ...TOGETHER.filter((group) => group.includes(field)).flat()]),
];

/** The fields of a record that an edit of these is compared by. */
const concerning = (record: Fields, input: Fields): Fields =>
  Object.fromEntries(
    Object.keys(input)
      .flatMap(mates)
      .filter((field) => field in record)
      .map((field) => [field, record[field]]),
  );

/** One change the person made in this tab, for the ones before and after it to know of. */
interface Press {
  stamp: EditStamp;
  input: Fields;
  /** The record as the server answered this one. */
  answer?: Fields;
  /** The server would not take it: it changed nothing. */
  refused?: boolean;
}
/** The person's own edits by record, in the order they were made. */
const presses = new Map<string, Press[]>();
const KEPT = 20;
let last = 0;
onAccountChange(() => presses.clear());

function remember(stamp: EditStamp, input: Fields): Press {
  const list = presses.get(stamp.record) ?? [];
  presses.set(stamp.record, list);
  const known = list.find((p) => p.stamp.at === stamp.at);
  if (known) return known;
  const press: Press = { stamp, input };
  list.push(press);
  list.sort((a, b) => a.stamp.at - b.stamp.at);
  if (list.length > KEPT) list.shift();
  return press;
}

/**
 * What to send with a change of `seen`, made now. `undefined` where the server has
 * no versions, and the change goes out as it did before they came.
 */
export function editOver(record: string, seen: SeenRecord, input: object): EditStamp | undefined {
  if (seen.version === undefined) return undefined;
  const mine = input as Fields;
  const known = [concerning(seen as Fields, mine)];
  for (const { input: theirs, stamp, answer, refused } of presses.get(record) ?? []) {
    /* One that is in what they saw has nothing to add to it. */
    if (refused || (answer && stamp.base !== seen.version)) continue;
    const over = pick(theirs, known[0]!);
    if (Object.keys(over).length > 0) known.push({ ...known.at(-1), ...over });
  }
  last = Math.max(Date.now(), last + 1);
  const stamp: EditStamp = { record, at: last, base: seen.version, known: copy(known) };
  remember(stamp, copy(mine));
  return stamp;
}
/** The same for a record that is not there yet: a manual rate for a day that has none. */
export const editOfNone = (record: string, input: object) =>
  editOver(record, { ...blank(input), version: NO_RECORD }, input);

const blank = (input: object): Fields =>
  Object.fromEntries(Object.keys(input).map((field) => [field, null]));
const pick = (from: Fields, fields: Fields): Fields =>
  Object.fromEntries(Object.entries(from).filter(([field]) => field in fields));
const copy = <T>(value: T): T => JSON.parse(JSON.stringify(value)) as T;

/**
 * The record was changed since the person saw it, in the very fields they changed.
 * Nothing was written. Theirs can be written over `current`, or let go.
 */
export class RecordChangedError extends ApiError {
  constructor(
    refusal: ApiError,
    readonly now: Fields | null,
    /** What is left of the edit to write. */
    readonly mine: Fields,
    /** Which of it somebody else has changed. */
    readonly fields: string[],
  ) {
    super(refusal.status, refusal.code, refusal.message, undefined, undefined, undefined, now);
    this.name = 'RecordChangedError';
  }
}

export const versionHeader = (version: string | undefined): Record<string, string> =>
  version === undefined ? {} : { [RECORD_VERSION_HEADER]: version };

/** Two rounds are one record changed twice while this was being sent; after that somebody is to look. */
const ROUNDS = 3;

/**
 * Sends an edit over the version it was made over. Refused, it is compared with the
 * record as it is now, field by field (`settled`), and goes again if nobody has to choose.
 */
export async function sendEdit<T extends object, I extends object>(
  stamp: EditStamp | undefined,
  input: I,
  write: (input: I, version: string | undefined) => Promise<T>,
): Promise<T> {
  if (!stamp) return write(input, undefined);
  const press = remember(stamp, copy(input as Fields));
  press.refused = false;
  let mine = input as Fields;
  let version = startOf(press);
  try {
    for (let round = 1; ; round += 1) {
      try {
        const answer = await write(mine as I, version);
        press.answer = copy(answer as Fields);
        return answer;
      } catch (error) {
        const now = changedTo(error);
        if (now === undefined) throw error;
        const { left, asked } = settled(press, mine, now ?? {});
        if (now !== null && Object.keys(left).length === 0) return now as T;
        if (now === null || asked.length > 0 || round === ROUNDS)
          throw new RecordChangedError(
            error as ApiError,
            now,
            left,
            asked.length > 0 ? asked : Object.keys(left),
          );
        mine = left;
        version = now.version as string;
      }
    }
  } catch (error) {
    press.refused = error instanceof ApiError && !isUnanswered(error);
    throw error;
  }
}

/** The record as a refusal of this kind has it; `undefined` for any other failure. */
const changedTo = (error: unknown): Fields | null | undefined =>
  error instanceof ApiError &&
  error.code === RECORD_CHANGED &&
  !(error instanceof RecordChangedError)
    ? (error.current as Fields | null | undefined)
    : undefined;

/** Those made over the same version as this one, before it. */
const before = ({ stamp }: Press): Press[] =>
  (presses.get(stamp.record) ?? []).filter(
    (p) => p.stamp.at < stamp.at && p.stamp.base === stamp.base,
  );
const after = (press: Press): Press[] =>
  (presses.get(press.stamp.record) ?? []).filter((p) => p.stamp.at > press.stamp.at && !p.refused);

/**
 * The version to go out over. Edits made one after another without a connection are
 * all made over the same one; the next goes over what the one before it left, if
 * what it changes was not changed by anybody else in that answer.
 */
function startOf(press: Press): string {
  const answer = before(press)
    .filter((p) => p.answer)
    .at(-1)?.answer;
  return answer && settled(press, press.input, answer).asked.length === 0
    ? (answer.version as string)
    : press.stamp.base;
}

/** What is left of an edit over the record as it is `now`, and what of that has to be asked about. */
function settled(press: Press, mine: Fields, now: Fields): { left: Fields; asked: string[] } {
  const known = [
    ...press.stamp.known,
    /* What an earlier one of theirs has made of its own fields: the server works some out itself. */
    ...before(press).flatMap(({ answer, input }) =>
      answer ? [{ ...press.stamp.known[0], ...concerning(answer, input) }] : [],
    ),
  ];
  const seen = press.stamp.known.at(-1) ?? {};
  const left: Fields = {};
  const asked: string[] = [];
  for (const [field, value] of Object.entries(mine)) {
    /* A later edit of theirs has set it to something else, and that one stands. */
    if (after(press).some((p) => field in p.input)) continue;
    const group = mates(field).filter((f) => f in mine || f in seen);
    const reads = (as: Fields) => group.every((f) => !(f in as) || sameValue(f, as[f], now[f]));
    if (reads({ ...seen, ...mine })) continue;
    left[field] = value;
    if (!known.some(reads)) asked.push(field);
  }
  return { left, asked };
}
