import { z } from '@hono/zod-openapi';
import { DecimalString } from './common.js';
import { CursorQuerySchema } from './balance-entry.js';
import { versioned } from './edit.js';
import { saysWhenWritten } from './written.js';

export const TransferDtoSchema = z
  .object({
    id: z.uuid(),
    ...versioned,
    fromAccountId: z.uuid(),
    toAccountId: z.uuid(),
    amountSent: DecimalString,
    amountReceived: DecimalString,
    occurredAt: z.iso.datetime(),
    note: z.string().nullable(),
    /** received / sent when currencies differ, else null. */
    realisedRate: DecimalString.nullable(),
    /** sent − received when currencies match, else null. */
    fee: DecimalString.nullable(),
    /** When it was written down. Absent from a list saved on a device before the API sent it. */
    createdAt: z.iso.datetime().optional(),
  })
  .openapi('Transfer');
export type TransferDto = z.infer<typeof TransferDtoSchema>;

export const CreateTransferInputSchema = z
  .object({
    fromAccountId: z.uuid(),
    toAccountId: z.uuid(),
    amountSent: DecimalString,
    amountReceived: DecimalString.optional(),
    occurredAt: z.iso.datetime().optional(),
    note: z.string().max(1000).nullable().optional(),
    ...saysWhenWritten,
  })
  .openapi('CreateTransferInput');
export type CreateTransferInput = z.infer<typeof CreateTransferInputSchema>;

export const UpdateTransferInputSchema = CreateTransferInputSchema.omit({ written: true })
  .partial()
  .openapi('UpdateTransferInput');
export type UpdateTransferInput = z.infer<typeof UpdateTransferInputSchema>;

export const TransfersQuerySchema = CursorQuerySchema.extend({ accountId: z.uuid().optional() });
export type TransfersQuery = z.infer<typeof TransfersQuerySchema>;
