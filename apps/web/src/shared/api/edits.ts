import { NO_RECORD, RECORD_CHANGED, RECORD_VERSION_HEADER } from '@magermoney/contracts';
import { onAccountChange } from '@/shared/cache/client-caches';
import { ApiError, isUnanswered, refusalIn, type ApiClient, type ResponseSchema } from './client';
import { madeNow } from './write-order';

/**
 * A change of a record says which version of it the person saw, and the server
 * refuses one made over another version, so that a late change never lies over a
 * newer one (ADR 0031). Most refusals need nobody: they are settled by the fields
 * (`edit-conflict.ts`), and only what somebody else has changed is asked about.
 */

export type Fields = Record<string, unknown>;

/** What an edit was made over. Kept with a write parked on the device: it must stay plain JSON. */
export interface EditStamp {
  /** Which record: `goals/<id>`. */
  record: string;
  /** When it was made; no two of one tab share it. */
  at: number;
  /** The version the person saw. */
  base: string;
  /**
   * The record as the person saw it, and then as each of their own earlier edits
   * leaves it. A record that reads as one of these has not been
   * changed by anybody else.
   */
  known: Fields[];
}

/** A record as it was in front of the person. No version: it came from a server that has none. */
export type SeenRecord = object & { version?: string | undefined };

/** One change the person made in this tab, for the ones before and after it to know of. */
export interface Press {
  stamp: EditStamp;
  input: Fields;
  /** The record as the server answered this one. */
  answer?: Fields;
  /** The server would not take it: it changed nothing. */
  refused?: boolean;
  /** Written over the very record they saw: whatever else the answer says is its work too. */
  alone?: boolean;
}
/** The person's own edits by record, in the order they were made. */
const presses = new Map<string, Press[]>();
const KEPT = 20;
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
  const known = [{ ...seen } as Fields];
  for (const { input: theirs, stamp, answer, refused } of presses.get(record) ?? []) {
    /* One that is in what they saw has nothing to add to it. */
    if (refused || (answer && stamp.base !== seen.version)) continue;
    const over = pick(theirs, known[0]!);
    if (Object.keys(over).length > 0) known.push({ ...known.at(-1), ...over });
  }
  const stamp: EditStamp = { record, at: madeNow(), base: seen.version, known: copy(known) };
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

/** What an edit that was refused over a newer record comes to. */
export interface Conflict {
  /** What is written when the person keeps theirs, and nothing that they were not shown. */
  mine: Fields;
  /** What is still written when they keep the present one: what nobody else has changed. */
  rest: Fields;
  /** Where the two part, their own field or not; none, and nobody has to choose. */
  fields: string[];
  /** What was typed for something that is another one now, and has to be entered again. */
  again: string[];
}

/**
 * The record was changed since the person saw it, in what they changed or in what goes
 * with it. Nothing was written. Theirs can be written over `now`, or let go.
 */
export class RecordChangedError extends ApiError implements Conflict {
  readonly mine: Fields;
  readonly rest: Fields;
  readonly fields: string[];
  readonly again: string[];
  constructor(
    refusal: ApiError,
    readonly now: Fields | null,
    { mine, rest, fields, again }: Conflict,
  ) {
    super(refusal.status, refusal.code, refusal.message, undefined, undefined, undefined, now);
    this.name = 'RecordChangedError';
    this.mine = mine;
    this.rest = rest;
    this.fields = fields;
    this.again = again;
  }
}

export const versionHeader = (version: string | undefined): Record<string, string> =>
  version === undefined ? {} : { [RECORD_VERSION_HEADER]: version };

/** Two rounds are one record changed twice while this was being sent; after that somebody is to look. */
const ROUNDS = 3;

/**
 * How a refusal is weighed. Few edits are ever refused, so the start does not pay for
 * it. If it does not come, the refusal stands as the server gave it: nothing is written.
 */
const rules = () => import('./edit-conflict');

/**
 * Sends an edit over the version it was made over. Refused, it is compared with the
 * record as it is now (`weigh`), and goes again if nobody has to choose.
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
  let version = await startOf(press);
  try {
    for (let round = 1; ; round += 1) {
      try {
        const answer = await write(mine as I, version);
        press.alone = round === 1 && (version === stamp.base || leftBy(press, version)?.alone);
        press.answer = copy(answer as Fields);
        return answer;
      } catch (error) {
        const now = changedTo(error);
        if (now === undefined) throw error;
        if (isGone(stamp, mine, now)) throw new ApiError(404, 'record_gone', 'Deleted meanwhile');
        const loaded = await rules().catch(() => undefined);
        if (!loaded) throw error;
        const conflict = loaded.weigh(contextOf(press), mine, now);
        const { fields } = conflict;
        if (now !== null && fields.length === 0) {
          if (Object.keys(conflict.mine).length === 0) return now as T;
          if (round < ROUNDS) {
            mine = conflict.mine;
            version = now.version as string;
            continue;
          }
          /* It changes under every try: all of it is shown. */
          conflict.fields = Object.keys(conflict.mine);
          conflict.rest = {};
        }
        throw new RecordChangedError(error as ApiError, now, conflict);
      }
    }
  } catch (error) {
    press.refused = error instanceof ApiError && !isUnanswered(error);
    throw error;
  }
}

/** A goal and an asset are deleted by a stamp: the server still has them, and the person does not. */
const isGone = ({ record }: EditStamp, input: Fields, now: Fields | null) =>
  /^(goals|assets)\//.test(record) && Boolean(now?.archivedAt) && !('archivedAt' in input);

/**
 * What to send with a deletion of `seen`, made now: which record the person has decided
 * about, their own edits of it that are still on the way in it (TASK-175).
 */
export const deletionOver = (record: string, seen: SeenRecord): EditStamp | undefined =>
  editOver(record, seen, {});

/** A record that shows an amount kept beside it goes with that amount, so it says the version of both. */
const wholeVersion = (of: Fields): string => (of.versionWithAmount ?? of.version) as string;

/**
 * Sends a deletion of the record the person saw. If it was changed since in anything
 * they can change, it stays, and they are asked again over what it is now
 * (`RecordChangedError`, with what they saw in `mine`). A record that is as they saw it
 * is deleted without a word, whatever its version.
 */
export async function sendDeletion<T>(
  stamp: EditStamp | undefined,
  send: (version: string | undefined) => Promise<T>,
): Promise<T> {
  if (!stamp) return send(undefined);
  const context = () => contextOf({ stamp, input: {} });
  let version = wholeVersion(stamp.known[0]!);
  for (let round = 1; ; round += 1) {
    try {
      return await send(version);
    } catch (error) {
      const now = changedTo(error);
      const loaded = now && (await rules().catch(() => undefined));
      if (!now || !loaded) throw error;
      const { seen } = context();
      const fields = loaded.partsSince(context(), now);
      if (fields.length === 0 && round < ROUNDS) {
        version = wholeVersion(now);
        continue;
      }
      const mine = Object.fromEntries(fields.map((field) => [field, seen[field]]));
      throw new RecordChangedError(error as ApiError, now, { mine, rest: {}, fields, again: [] });
    }
  }
}

/**
 * The request itself. A deletion answers with nothing, and a refusal of one with the
 * record as it is now, so it is read by that record's own contract.
 */
export async function deleteRecord(
  client: ApiClient,
  path: string,
  record: ResponseSchema<object>,
  version?: string,
  /** What else the person was shown of it, for the server to compare. */
  shown?: object,
): Promise<void> {
  const res = await client.fetch(path, {
    method: 'DELETE',
    headers: versionHeader(version),
    ...(shown ? { body: JSON.stringify(shown) } : {}),
  });
  if (!res.ok) throw await refusalIn(res, record);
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

/** The edit of theirs whose answer had this version. */
const leftBy = (press: Press, version: string) =>
  before(press).find((p) => p.answer?.version === version);

/** What an edit is weighed by, besides itself. */
export interface EditContext {
  record: string;
  /** What the record may read as with nobody else having changed it. The first is what the person saw. */
  known: Fields[];
  /** As the person had it in front of them, their earlier edits in it. */
  seen: Fields;
  /** Their own earlier edits, with what the server has made of them. */
  answered: { input: Fields; answer: Fields; alone?: boolean | undefined }[];
  /** What a later edit of theirs has set to something else: that one stands. */
  passed: ReadonlySet<string>;
}
const contextOf = (press: Press): EditContext => ({
  record: press.stamp.record,
  known: press.stamp.known,
  seen: press.stamp.known.at(-1) ?? {},
  answered: before(press).flatMap(({ input, answer, alone }) =>
    answer ? [{ input, answer, alone }] : [],
  ),
  passed: new Set(after(press).flatMap((p) => Object.keys(p.input))),
});

/**
 * The version to go out over. Edits made one after another without a connection are
 * all made over the same one; the next goes over what the one before it left, if
 * what it changes was not changed by anybody else in that answer.
 */
async function startOf(press: Press): Promise<string> {
  const answer = before(press)
    .filter((p) => p.answer)
    .at(-1)?.answer;
  if (!answer) return press.stamp.base;
  const loaded = await rules().catch(() => undefined);
  return loaded?.weigh(contextOf(press), press.input, answer).fields.length === 0
    ? (answer.version as string)
    : press.stamp.base;
}
