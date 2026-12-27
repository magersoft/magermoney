/**
 * The `Idempotency-Key` a create carries (ADR 0007). The API answers a request
 * that repeats a key with the first response instead of writing a second row,
 * so a POST whose answer was lost on a flaky connection can be sent again.
 */

import { IDEMPOTENCY_KEY_HEADER, IDEMPOTENCY_TTL_DAYS } from '@magermoney/contracts';
import { ApiError, isNetworkFailure, isSessionLost, isUnanswered } from './client';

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
 * The key has already made a record, out of other values: an answer was lost, and
 * the person changed something before pressing again. The key stays, so that no
 * press writes a second record by itself; `another` is for when they say they
 * want one (`SavedBefore` asks).
 */
export class SavedBeforeError extends ApiError {
  constructor(
    refusal: ApiError,
    /** The next send goes out under a key of its own. */
    readonly another: () => void,
  ) {
    super(refusal.status, refusal.code, refusal.message, refusal.field, undefined, refusal.saved);
    this.name = 'SavedBeforeError';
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

/**
 * One key per intent. A form holds one and every attempt of the same save goes
 * out under it: the mutation's own retries carry it in their variables, and so
 * does a second tap on «Save» after the first one got no answer — that first
 * attempt may have landed with only its answer lost, and the API will answer the
 * repeat from it.
 *
 * Once the outcome is known the intent is over and the next save gets a new
 * key: after a success, after the write was parked (the parked mutation keeps
 * its key in its variables), and after a refusal from the server, which wrote
 * nothing. The one refusal that says the opposite is `SavedBeforeError`.
 */
export function intentKey() {
  let key = newIdempotencyKey();
  return {
    async send<T>(write: (key: string) => Promise<T>): Promise<T> {
      const sent = key;
      try {
        const result = await write(sent);
        if (key === sent) key = newIdempotencyKey();
        return result;
      } catch (error) {
        const renew = () => {
          if (key === sent) key = newIdempotencyKey();
        };
        if (error instanceof ApiError && error.code === 'idempotency_key_reused')
          throw new SavedBeforeError(error, renew);
        if (!leavesOpen(error)) renew();
        throw error;
      }
    },
  };
}
