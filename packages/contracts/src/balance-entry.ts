import { z } from '@hono/zod-openapi';
import { DecimalString, spendMovement } from './common.js';
import { versioned } from './edit.js';
import { saysWhenWritten } from './written.js';

export const BalanceEntryOriginSchema = z.enum(['manual', 'transfer', 'inflow']);

export const BalanceEntryDtoSchema = z
  .object({
    id: z.uuid(),
    ...versioned,
    accountId: z.uuid(),
    amount: DecimalString,
    recordedAt: z.iso.datetime(),
    origin: BalanceEntryOriginSchema,
    ...spendMovement,
    fell: DecimalString.nullable().optional(),
    transferId: z.uuid().nullable(),
    inflowId: z.uuid().nullable().default(null),
    note: z.string().nullable(),
  })
  .openapi('BalanceEntry');
export type BalanceEntryDto = z.infer<typeof BalanceEntryDtoSchema>;

const entryFields = {
  amount: DecimalString,
  recordedAt: z.iso.datetime().optional(),
  note: z.string().max(1000).nullable().optional(),
};

export const RecordBalanceInputSchema = z
  .object({
    ...entryFields,
    ...saysWhenWritten,
    /**
     * When the person wrote it, with the Account in front of them as one of the
     * active ones. Given, the balance is refused if the Account was in the archive
     * by then; one that was written earlier and only waited for a connection is
     * taken. Left out, the archive is not asked about.
     */
    activeAt: z.iso.datetime().optional(),
  })
  .openapi('RecordBalanceInput');
export type RecordBalanceInput = z.infer<typeof RecordBalanceInputSchema>;

export const UpdateBalanceInputSchema = z
  .object(entryFields)
  .partial()
  .openapi('UpdateBalanceInput');
export type UpdateBalanceInput = z.infer<typeof UpdateBalanceInputSchema>;

/** Cursor = `${isoTimestamp}|${id}` of the last row seen; rows strictly before it are returned. */
export const CursorQuerySchema = z.object({
  limit: z.coerce.number().int().min(1).max(200).default(50),
  before: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}T[^|]+\|[0-9a-f-]{36}$/)
    .optional(),
});
export type CursorQuery = z.infer<typeof CursorQuerySchema>;
