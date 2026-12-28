import { z } from '@hono/zod-openapi';
import { parseMonthKey } from '@magermoney/domain';
import {
  CurrencyCodeSchema,
  DecimalString,
  IsoDateSchema,
  PositiveDecimalString,
} from './common.js';
import { versioned } from './edit.js';

/** A month as `YYYY-MM`, the way it travels in URLs and JSON; a 13th month is refused. */
export const MonthKeySchema = z
  .string()
  .refine((s) => parseMonthKey(s) !== null, { message: 'must be a month as YYYY-MM' })
  .openapi({ example: '2026-11' });

/** The longest comment a month keeps (mirrored by a check in the database). */
export const SNAPSHOT_COMMENT_MAX = 500;
const comment = z.string().trim().min(1).max(SNAPSHOT_COMMENT_MAX);

/**
 * A closed or imported month. A closed one holds the balance of every Account
 * that was active and every rate of the day it was taken; an imported
 * (`legacy`) one holds only the totals the spreadsheet typed in USD, EUR and
 * RUB. The client derives every other figure from these (ADR 0003).
 */
export const SnapshotDtoSchema = z
  .object({
    id: z.uuid(),
    ...versioned,
    month: MonthKeySchema,
    kind: z.enum(['closed', 'legacy']),
    /** Closed: the day of the close. Legacy: the day the last imported row was written, else null. */
    takenOn: IsoDateSchema.nullable(),
    /** Planned monthly outgo in USD, frozen at the close; null when nothing was planned or the month is legacy. */
    plannedOutgoUsd: DecimalString.nullable(),
    comment: z.string().nullable(),
    balances: z.array(
      z.object({ accountId: z.uuid(), amount: DecimalString, currency: CurrencyCodeSchema }),
    ),
    rates: z.array(z.object({ base: CurrencyCodeSchema, valueInUsd: PositiveDecimalString })),
    totals: z.array(z.object({ currency: CurrencyCodeSchema, amount: DecimalString })),
  })
  .openapi('Snapshot');
export type SnapshotDto = z.infer<typeof SnapshotDtoSchema>;

/** Closing a month: the server freezes the balances, the rates and the plan of the day itself. */
export const CloseMonthInputSchema = z
  .object({ month: MonthKeySchema, comment: comment.nullable().optional() })
  .openapi('CloseMonthInput');
export type CloseMonthInput = z.infer<typeof CloseMonthInputSchema>;

/** Retaking the latest closed month: the comment says why, so it is required. */
export const RetakeInputSchema = z.object({ comment }).openapi('RetakeInput');
export type RetakeInput = z.infer<typeof RetakeInputSchema>;
