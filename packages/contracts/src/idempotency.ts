import { z } from '@hono/zod-openapi';

/**
 * The header a create carries so that sending it twice writes once. The client
 * makes one key per intent and sends it on every retry of that intent, the
 * replay of a write parked offline included; the API answers a repeat with the
 * first response. Optional: a request without it behaves as it always has.
 */
export const IDEMPOTENCY_KEY_HEADER = 'idempotency-key';

/**
 * How many days the API remembers a key. It forgets a key once the day it was
 * claimed is this many days behind today (UTC), so a key answers repeats for at
 * least this long. Automatic retries land within seconds; a write parked
 * offline can wait on the device for weeks. The web app does not send a create
 * parked for longer than this: it may already be in the journal with only its
 * answer lost, and a repeat would write it again (ADR 0013).
 */
export const IDEMPOTENCY_TTL_DAYS = 30;

/** Set on a response that is the stored answer to an earlier request, not a new write. */
export const IDEMPOTENT_REPLAYED_HEADER = 'idempotent-replayed';

export const IdempotencyKeyHeaderSchema = z.object({
  [IDEMPOTENCY_KEY_HEADER]: z
    .uuid()
    .optional()
    .openapi({
      description:
        'One UUID per intent, repeated on every retry. A repeat gets the first response back; the same key with another body is 422 idempotency_key_reused. Kept for ' +
        `${IDEMPOTENCY_TTL_DAYS} days.`,
      example: '0f8d3c1e-5b7a-4c2d-9e6f-1a2b3c4d5e6f',
    }),
});
