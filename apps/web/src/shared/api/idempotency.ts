/**
 * The `Idempotency-Key` a create carries (ADR 0007). The API answers a request
 * that repeats a key with the first response instead of writing a second row,
 * so a POST whose answer was lost on a flaky connection can be sent again.
 */

import { useQueryClient, type QueryClient } from '@tanstack/vue-query';
import { IDEMPOTENCY_KEY_HEADER, IDEMPOTENCY_TTL_DAYS } from '@magermoney/contracts';
import { onAccountChange } from '@/shared/cache/client-caches';
import { ApiError, askWhetherSaved, isNetworkFailure, isSessionLost, isUnanswered } from './client';
import { useOwnerId } from './use-api';

const DAY_MS = 24 * 3_600_000;

/**
 * How long after a write was made the device still counts on the server
 * remembering its key: a day short of the API's own limit, for a device clock
 * that runs ahead of the server's.
 */
export const KEY_LIFETIME = (IDEMPOTENCY_TTL_DAYS - 1) * DAY_MS;

/** A fresh key: one per intent, never per attempt. */
export const newIdempotencyKey = (): string => crypto.randomUUID();

/**
 * The header for a write's key. A write with none — a mutation parked by a
 * release that did not have keys yet — goes out without it, as it used to.
 */
export const idempotencyHeaders = (key: string | undefined): Record<string, string> =>
  key ? { [IDEMPOTENCY_KEY_HEADER]: key } : {};

/**
 * The key has already made a record, by a try whose answer was lost: out of
 * other values, when the person changed something before pressing again, or out
 * of the same ones, when they wrote it all anew in a form opened afresh. The key
 * stays, so that no press writes a second record by itself, until the person
 * says what they want (`SavedBefore` asks).
 */
export class SavedBeforeError extends ApiError {
  /** What is saved is what is written here now, to the last value. */
  readonly same: boolean;
  constructor(
    refusal: ApiError,
    /** The person has decided: the next send goes out under a key of its own. */
    readonly settle: () => void,
  ) {
    super(refusal.status, refusal.code, refusal.message, refusal.field, undefined, refusal.saved);
    this.name = 'SavedBeforeError';
    /* Other values are a refusal of the server's; the same ones are its first answer, told as one. */
    this.same = refusal.status < 400;
  }
}

/**
 * Whether a failure leaves the write open: it may have been saved, now or by an
 * earlier try, so a repeat has to carry the same key. A failure of the server
 * counts, whatever it says: the key is kept there only together with the write,
 * so sending it again is safe either way. So does being turned away at the door
 * (no session, too many requests): that says nothing of the try before.
 */
const leavesOpen = (error: unknown): boolean =>
  isNetworkFailure(error) ||
  isUnanswered(error) ||
  isSessionLost(error) ||
  (error instanceof ApiError && (error.status >= 500 || error.status === 429));

/** A write that went out and whose outcome is not known. */
interface Intent {
  readonly key: string;
  readonly owner: string | null;
  readonly kind: string;
  readonly madeAt: number;
  /** Every try under the key: what was written, by how the person would know it, and the request it went as. */
  readonly tries: Map<string, unknown>;
}

/**
 * The writes nobody knows the outcome of, above the forms that made them: a
 * sheet is closed and built anew, and what it sent may be saved all the same.
 * In memory only, for as long as the page lives: they hold amounts. Nothing of
 * one account is left for the next: they are named by their owner, and thrown
 * away at sign-out.
 */
let unsettled = new WeakMap<QueryClient, Set<Intent>>();
onAccountChange(() => {
  unsettled = new WeakMap();
});
function unsettledOf(qc: QueryClient): Set<Intent> {
  const found = unsettled.get(qc) ?? new Set<Intent>();
  unsettled.set(qc, found);
  return found;
}

/** What became of the write under this key is known after all, and not from its form. */
export function settleKey(qc: QueryClient, key: string): void {
  for (const intent of unsettledOf(qc)) if (intent.key === key) unsettledOf(qc).delete(intent);
}

/** One text for one set of values, whatever order they were put in. */
const textOf = (value: unknown): string =>
  JSON.stringify(value, (_name, v: unknown) =>
    typeof v === 'object' && v !== null && !Array.isArray(v)
      ? Object.fromEntries(Object.entries(v).sort(([a], [b]) => (a < b ? -1 : 1)))
      : v,
  );

/**
 * One key per intent. Every attempt of the same save goes out under it: the
 * mutation's own retries carry it in their variables, and so does a second tap
 * on «Save» after the first one got no answer — that first attempt may have
 * landed with only its answer lost, and the API will answer the repeat from it.
 *
 * Once the outcome is known the intent is over and the next save gets a new
 * key: after a success, after the write was parked (the parked mutation keeps
 * its key in its variables), and after a refusal from the server, which wrote
 * nothing. The one refusal that says the opposite is `SavedBeforeError`.
 *
 * Until then the intent outlives its form (ADR 0007). The same thing written in
 * a form opened anew goes out under the same key, so it is never saved twice in
 * silence. Nor is it dropped in silence, for it may be meant as another one:
 * where it turns out to be saved already, that too is a `SavedBeforeError`.
 * Anything else written there is a new record. `fresh` is that new opening, for
 * a sheet that stays mounted between two of them.
 *
 * A write put right from the list of unsaved ones has its key already, and
 * `fresh` is given it: it is one record under one key, whether it is sent from
 * the form or once more from the list, and no question is due about the same
 * values. The refusal gave the key back, so nothing is saved under it yet.
 *
 * `kind` tells apart what is written where. `known` is what the values are to
 * the person, where a request can say one thing in two ways: a category is sent
 * by its name until the list has it, and by its id from then on. A repeat goes
 * out as the request it was the first time, or the server takes it for another.
 */
export function useIntent<I>(kind: string, known: (input: I) => unknown = (input) => input) {
  const qc = useQueryClient();
  const ownerId = useOwnerId();
  let mine: Intent | undefined;
  /** Taken over from a form that is gone: the person here has not seen it fail. */
  let inherited = false;
  /** The key the record came with, until something is known to be saved under it. */
  let given: string | undefined;

  function inherit(owner: string | null, text: string): Intent | undefined {
    for (const intent of unsettledOf(qc)) {
      if (intent.owner !== owner || Date.now() - intent.madeAt > KEY_LIFETIME)
        unsettledOf(qc).delete(intent);
      else if (intent.kind === kind && intent.tries.has(text)) return intent;
    }
    return undefined;
  }

  return {
    async send<T>(input: I, write: (key: string, input: I) => Promise<T>): Promise<T> {
      const text = textOf(known(input));
      if (!mine) {
        const owner = ownerId();
        const found = given
          ? [...unsettledOf(qc)].find((i) => i.key === given && i.owner === owner)
          : inherit(owner, text);
        inherited = !given && found !== undefined;
        mine = found ?? {
          key: given ?? newIdempotencyKey(),
          owner,
          kind,
          madeAt: Date.now(),
          tries: new Map(),
        };
        unsettledOf(qc).add(mine);
      }
      const intent = mine;
      if (!intent.tries.has(text)) intent.tries.set(text, input);
      const over = () => {
        unsettledOf(qc).delete(intent);
        if (mine === intent) mine = undefined;
      };
      /** The same, and the key has a record: it is no key for another one. */
      const settle = () => {
        over();
        if (given === intent.key) given = undefined;
      };
      const asked = inherited ? askWhetherSaved(intent.key) : undefined;
      try {
        const result = await write(intent.key, intent.tries.get(text) as I);
        settle();
        return result;
      } catch (error) {
        if (error instanceof ApiError && error.code === 'idempotency_key_reused')
          throw new SavedBeforeError(error, settle);
        if (!leavesOpen(error)) over();
        throw error;
      } finally {
        asked?.();
      }
    },
    fresh(key?: string): void {
      mine = undefined;
      given = key;
    },
  };
}
