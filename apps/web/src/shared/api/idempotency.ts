/**
 * The `Idempotency-Key` a create carries (ADR 0007). The API answers a request
 * that repeats a key with the first response instead of writing a second row,
 * so a POST whose answer was lost on a flaky connection can be sent again.
 */

import { IDEMPOTENCY_KEY_HEADER } from '@magermoney/contracts';
import { isNetworkFailure } from './client';

/** A fresh key: one per intent, never per attempt. */
export const newIdempotencyKey = (): string => crypto.randomUUID();

/**
 * The header for a write's key. A write with none — a mutation parked by a
 * release that did not have keys yet — goes out without it, as it used to.
 */
export const idempotencyHeaders = (key: string | undefined): Record<string, string> =>
  key ? { [IDEMPOTENCY_KEY_HEADER]: key } : {};

/**
 * One key per intent. A form holds one and every attempt of the same save goes
 * out under it: the mutation's own retries carry it in their variables, and so
 * does a second tap on «Save» after the first one failed on the network — that
 * first attempt may have landed with only its answer lost, and the API will
 * answer the repeat from it.
 *
 * Once the outcome is known the intent is over and the next save gets a new
 * key: after a success, after the write was parked (the parked mutation keeps
 * its key in its variables), and after a refusal from the server, which wrote
 * nothing.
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
        if (!isNetworkFailure(error) && key === sent) key = newIdempotencyKey();
        throw error;
      }
    },
  };
}
