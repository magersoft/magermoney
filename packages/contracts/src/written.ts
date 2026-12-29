import { z } from '@hono/zod-openapi';
import { DecimalString } from './common.js';

/** How many writes of the same device one may name as made before it. */
export const WRITTEN_AFTER_LIMIT = 200;

/**
 * What a create says of itself: how long ago the person wrote it, and what the same
 * device had on its way by then. A write that waited for a connection reaches the
 * server later than others that were made after it, and only this tells the order.
 *
 * An age and not a time: the clock of a phone may be wrong, and it is wrong at both
 * ends of a wait. It is counted again at every try, so it is no part of what the
 * `Idempotency-Key` remembers. One that makes no sense is taken for none given: a
 * record is never lost for it.
 */
export const WrittenSchema = z
  .object({
    /** Milliseconds from the press to this request. */
    ago: z.number().int(),
    /** The keys of the creates the device made earlier: the person knew of them, as they were answered. */
    after: z.array(z.uuid()).max(WRITTEN_AFTER_LIMIT).optional(),
    /**
     * The Transfers and Inflows the device had changed by then with no answer yet, and what
     * its change leaves on each Account, with a sign. An edit has no key, and a record that
     * holds another amount was changed by somebody else too. One changed twice is named
     * twice, for the later change may be refused. No `moves` from a change an earlier
     * release has parked.
     */
    edits: z
      .array(z.object({ id: z.uuid(), moves: z.record(z.uuid(), DecimalString).optional() }))
      .max(WRITTEN_AFTER_LIMIT)
      .optional(),
    /**
     * The answer to a question (`moved`): on which Account, and the newest entry the
     * person was shown there. Whatever came after it is asked about anew, also what was
     * written earlier and has arrived since.
     */
    over: z
      .array(z.object({ accountId: z.uuid(), entryId: z.uuid() }))
      .max(2)
      .optional(),
  })
  .openapi('Written');
export type Written = z.infer<typeof WrittenSchema>;

/** For the creates that move a balance. */
export const saysWhenWritten = {
  written: WrittenSchema.optional()
    .catch(undefined)
    .openapi({
      type: 'object',
      description:
        'How long ago the person wrote it (`ago`, milliseconds) and the keys of the earlier writes of ' +
        'the same device still on their way (`after`, `edits`). No part of what an Idempotency-Key remembers; ' +
        'one that makes no sense is ignored.',
    }),
};

/** Why a balance was not written: money has moved on the Account since the person wrote it. */
export const BALANCE_MOVED = 'balance_moved';
/** Why a Transfer or a credited Inflow was not: a balance was written after it, and may count it. */
export const BALANCE_WRITTEN_SINCE = 'balance_written_since';
