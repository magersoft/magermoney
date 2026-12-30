import { z } from '@hono/zod-openapi';
import { MARK_COLORS, isMarkEmoji } from '@magermoney/domain';
import { CurrencyUsageSchema } from './currency-usage.js';
export const DecimalString = z
  .string()
  .regex(/^-?\d+(\.\d+)?$/)
  .openapi({ example: '24715.00', description: 'Exact decimal as a string' });
export const IsoDateSchema = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/)
  .openapi({ example: '2026-09-11' });
export const CurrencyCodeSchema = z
  .string()
  .min(2)
  .max(10)
  .regex(/^[A-Z0-9]+$/)
  .openapi({ example: 'EUR' });
/**
 * The record an `Idempotency-Key` has already made: which one it is and where to
 * find it, and nothing of what is in it.
 */
export const SavedBeforeSchema = z.object({
  id: z.uuid(),
  /** Of a balance or an inflow. */
  accountId: z.uuid().nullable().optional(),
  /** Of an inflow. */
  incomeSourceId: z.uuid().optional(),
});
export type SavedBefore = z.infer<typeof SavedBeforeSchema>;

/** How many of the operations in question are named; of the rest only the number is told. */
export const MOVED_BY_SHOWN = 3;
/** Backward-compatible details of a spend presented as a balance. */
export const spendMovement = {
  bySpend: z.literal(true).optional(),
  spendId: z.uuid().nullable().optional(),
  spent: DecimalString.optional(),
};

export const MovedBySchema = z.object({
  ...spendMovement,
  kind: z.enum(['transfer', 'inflow', 'balance']),
  /** They knew of the record, and it was changed since: `amount` is what it is now. */
  edited: z.boolean(),
  /** What it puts on the Account, with a sign. Of a balance written anew, that balance. */
  amount: DecimalString,
  /** The other Account of a Transfer, the source of an Inflow. */
  name: z.string().nullable(),
  /** When it reached the server. */
  cameAt: z.iso.datetime(),
  /** What it is dated by: an Inflow by a day, the others by a moment. */
  recordedAt: z.iso.datetime(),
  receivedOn: IsoDateSchema.nullable(),
});
export type MovedBy = z.infer<typeof MovedBySchema>;

/**
 * With `balance_moved` and `balance_written_since`: an Account in question, what has come
 * there since, and what to choose from.
 */
export const MovedBalanceSchema = z.object({
  accountId: z.uuid(),
  /** What is on the Account now. */
  balance: DecimalString,
  /**
   * What it would be with this write and with all that has come since. Null where that
   * is not to be worked out: the balance itself was written anew, or a record the person
   * knew of was changed, and what it was before is not kept.
   */
  together: DecimalString.nullable(),
  /** The newest entry of it: goes back in `written.over` with the answer. Null when none is left. */
  entryId: z.uuid().nullable(),
  /** What the question is about, newest first, and how many more there are. */
  since: z.array(MovedBySchema),
  more: z.number().int().min(0),
});
export type MovedBalance = z.infer<typeof MovedBalanceSchema>;

export const ErrorDtoSchema = z
  .object({
    code: z.string(),
    message: z.string(),
    /** The field of the body the refusal is about, when it is about one. */
    field: z.string().optional(),
    /** With `CURRENCY_IN_USE`: the records that still hold the currency. */
    usage: CurrencyUsageSchema.extend({
      spends: z.number().int().nonnegative().optional(),
    }).optional(),
    /** With `idempotency_key_reused`: the record the key has already made. */
    saved: SavedBeforeSchema.optional(),
    /** With `record_changed`: the record as it is now, or null when it is not there any more. */
    current: z.looseObject({}).nullable().optional(),
    /** With `balance_moved` and `balance_written_since`: what to choose from. */
    moved: z.array(MovedBalanceSchema).optional(),
  })
  .openapi('Error');
export type ErrorDto = z.infer<typeof ErrorDtoSchema>;

/** Amounts that may be zero but never negative: a gross amount, an expense, a budget limit. */
export const NonNegativeDecimalString = DecimalString.refine((v) => !v.startsWith('-'), {
  message: 'must not be negative',
});
/** Amounts that must be greater than zero: an inflow, a realised rate. */
export const PositiveDecimalString = DecimalString.refine((v) => /^(?!-)(?=.*[1-9])/.test(v), {
  message: 'must be greater than zero',
});
/** A share such as a tax or commission rate: 0 ≤ value < 1, as a decimal string. */
export const FractionString = DecimalString.refine((v) => /^0(\.\d+)?$/.test(v), {
  message: 'must be at least 0 and less than 1',
}).openapi({ example: '0.15' });

/** One emoji marking a goal or an asset, drawn on its disc in place of the initial. */
export const MarkEmojiSchema = z
  .string()
  .refine(isMarkEmoji, { message: 'must be a single emoji' })
  .openapi({ example: '🚗' });
/** A card-palette colour for a goal's or an asset's disc, by name. */
export const MarkColorSchema = z.enum(MARK_COLORS);
