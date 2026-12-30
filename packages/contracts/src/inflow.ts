import { z } from '@hono/zod-openapi';
import {
  CurrencyCodeSchema,
  DecimalString,
  IsoDateSchema,
  PositiveDecimalString,
} from './common.js';
import { PayDaysSchema } from './income-source.js';
import { versioned, VersionSchema } from './edit.js';
import { MonthKeySchema } from './snapshot.js';
import { saysWhenWritten } from './written.js';

export const InflowDtoSchema = z
  .object({
    id: z.uuid(),
    ...versioned,
    incomeSourceId: z.uuid(),
    amount: DecimalString,
    currency: CurrencyCodeSchema,
    receivedOn: IsoDateSchema,
    realisedRateToUsd: DecimalString.nullable(),
    accountId: z.uuid().nullable(),
    /** What landed on the Account, in the Account's currency; null when the Inflow is not credited. */
    creditedAmount: DecimalString.nullable(),
    /** creditedAmount / amount when the Account holds another currency, else null. */
    realisedRate: DecimalString.nullable(),
    note: z.string().nullable(),
    /** When it was written down. Absent from a list saved on a device before the API sent it. */
    createdAt: z.iso.datetime().optional(),
  })
  .openapi('Inflow');
export type InflowDto = z.infer<typeof InflowDtoSchema>;

export const UndoPaydaySchema = z.object({
  sourceVersion: VersionSchema,
  previous: z.union([IsoDateSchema, z.literal('none')]),
});
export const DeleteInflowQuerySchema = UndoPaydaySchema.partial().refine(
  (q) => (q.previous === undefined) === (q.sourceVersion === undefined),
);
/** The answer to writing one down. */
export const CreatedInflowSchema = InflowDtoSchema.extend({
  /** The closed month it went into, whose result is another one now; null when none. */
  closedMonth: MonthKeySchema.nullable().optional(),
  undoPayday: UndoPaydaySchema.optional(),
}).openapi('CreatedInflow');
export type CreatedInflowDto = z.infer<typeof CreatedInflowSchema>;

const inflowFields = {
  incomeSourceId: z.uuid(),
  amount: PositiveDecimalString,
  /** Defaults to the source's currency. */
  currency: CurrencyCodeSchema.optional(),
  /** Defaults to today. */
  receivedOn: IsoDateSchema.optional(),
  realisedRateToUsd: PositiveDecimalString.nullable().optional(),
  note: z.string().max(1000).nullable().optional(),
};

const creditNeedsAccount = (v: {
  accountId?: string | null | undefined;
  creditedAmount?: string | null | undefined;
}) => v.creditedAmount == null || v.accountId !== null;
const CREDIT_MESSAGE = {
  message: 'creditedAmount requires accountId',
  path: ['creditedAmount'],
};

export const CreateInflowInputSchema = z
  .object({
    ...inflowFields,
    accountId: z.uuid().optional(),
    creditedAmount: PositiveDecimalString.optional(),
    payday: z
      .union([
        z.object({
          date: IsoDateSchema,
          payDays: PayDaysSchema,
          next: IsoDateSchema.optional(),
          paidThrough: IsoDateSchema.nullable(),
        }),
        // Writes already parked by a client that only kept the version.
        z.object({ date: IsoDateSchema, version: VersionSchema }),
      ])
      .optional(),
    ...saysWhenWritten,
  })
  .refine((v) => v.creditedAmount === undefined || v.accountId !== undefined, CREDIT_MESSAGE)
  .openapi('CreateInflowInput');
export type CreateInflowInput = z.infer<typeof CreateInflowInputSchema>;

/** `accountId: null` removes the credit; leaving it out keeps the Account as it is. */
export const UpdateInflowInputSchema = z
  .object({
    ...inflowFields,
    accountId: z.uuid().nullable(),
    creditedAmount: PositiveDecimalString.nullable(),
  })
  .partial()
  .refine(creditNeedsAccount, CREDIT_MESSAGE)
  .openapi('UpdateInflowInput');
export type UpdateInflowInput = z.infer<typeof UpdateInflowInputSchema>;

/** Cursor = `${receivedOn}|${id}` of the last row seen; rows strictly older come next. */
export const InflowsQuerySchema = z.object({
  from: IsoDateSchema.optional(),
  to: IsoDateSchema.optional(),
  sourceId: z.uuid().optional(),
  limit: z.coerce.number().int().min(1).max(200).default(50),
  before: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}\|[0-9a-f-]{36}$/)
    .optional(),
});
export type InflowsQuery = z.infer<typeof InflowsQuerySchema>;

export const LegacyIncomeSchema = z
  .object({
    month: IsoDateSchema,
    usd: DecimalString,
    eur: DecimalString,
    rub: DecimalString,
    usdRub: PositiveDecimalString,
    eurUsd: PositiveDecimalString,
  })
  .openapi('LegacyIncome');
export type LegacyIncomeDto = z.infer<typeof LegacyIncomeSchema>;
