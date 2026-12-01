import { z } from '@hono/zod-openapi';

/**
 * The header a create carries so that sending it twice writes once. The client
 * makes one key per intent and sends it on every retry of that intent, the
 * replay of a write parked offline included; the API answers a repeat with the
 * first response. Optional: a request without it behaves as it always has.
 */
export const IDEMPOTENCY_KEY_HEADER = 'idempotency-key';

/** Set on a response that is the stored answer to an earlier request, not a new write. */
export const IDEMPOTENT_REPLAYED_HEADER = 'idempotent-replayed';

export const IdempotencyKeyHeaderSchema = z.object({
  [IDEMPOTENCY_KEY_HEADER]: z.uuid().optional().openapi({
    description:
      'One UUID per intent, repeated on every retry. A repeat gets the first response back; the same key with another body is 422 idempotency_key_reused. Kept for 30 days.',
    example: '0f8d3c1e-5b7a-4c2d-9e6f-1a2b3c4d5e6f',
  }),
});
