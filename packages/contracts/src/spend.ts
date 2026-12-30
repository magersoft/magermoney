import { z } from '@hono/zod-openapi';
import { CurrencyCodeSchema, DecimalString, PositiveDecimalString } from './common.js';
import { VersionSchema } from './edit.js';
import { saysWhenWritten } from './written.js';

export const EntryRefSchema = z.object({ id: z.uuid(), version: VersionSchema.min(1) });
export const StatedBalanceSchema = EntryRefSchema.extend({
  amount: DecimalString,
  at: z.iso.datetime(),
});
export const SpendSeenSchema = z.strictObject({
  current: EntryRefSchema.nullable(),
  stated: EntryRefSchema.nullable(),
});
export type SpendSeen = z.infer<typeof SpendSeenSchema>;

const quickWay = z.enum(['counted', 'debit']);
const fields = {
  way: quickWay,
  amount: PositiveDecimalString,
  currency: CurrencyCodeSchema,
  budgetId: z.uuid().nullable(),
  spentOn: z.iso.date(),
  note: z.string().max(1000).nullable(),
};
export const SpendDtoSchema = z
  .object({
    ...fields,
    id: z.uuid(),
    version: VersionSchema,
    accountId: z.uuid(),
    way: z.enum(['balance', 'counted', 'debit']),
    accountAmount: PositiveDecimalString,
    budgetAmount: PositiveDecimalString.nullable(),
    createdAt: z.iso.datetime(),
    knownAt: z.iso.datetime(),
    updatedAt: z.iso.datetime(),
  })
  .openapi('Spend');
export type SpendDto = z.infer<typeof SpendDtoSchema>;

export const CreateSpendInputSchema = z
  .strictObject({
    ...fields,
    accountId: z.uuid(),
    budgetId: fields.budgetId.optional(),
    note: fields.note.optional(),
    seen: SpendSeenSchema,
    queued: z.boolean().optional(),
    ...saysWhenWritten,
  })
  .openapi('CreateSpendInput');
export type CreateSpendInput = z.infer<typeof CreateSpendInputSchema>;

export const UpdateSpendInputSchema = z
  .strictObject(fields)
  .partial()
  .extend({
    seen: SpendSeenSchema.optional(),
  })
  .openapi('UpdateSpendInput');
export type UpdateSpendInput = z.infer<typeof UpdateSpendInputSchema>;
export const DeleteSpendInputSchema = z.strictObject({ seen: SpendSeenSchema.optional() });

export const SpendsFromBalanceInputSchema = z
  .strictObject({
    entry: EntryRefSchema,
    spentOn: fields.spentOn,
    rows: z.array(z.strictObject({ budgetId: z.uuid(), amount: PositiveDecimalString })).min(1),
  })
  .openapi('SpendsFromBalanceInput');
export type SpendsFromBalanceInput = z.infer<typeof SpendsFromBalanceInputSchema>;

// Pass next back as before without interpreting it. Only the server knows the sort key.
const cursor = z.string().min(1).max(256);
export const SpendsPageSchema = z
  .object({
    items: z.array(SpendDtoSchema),
    next: cursor.nullable(),
  })
  .openapi('SpendsPage');
export type SpendsPage = z.infer<typeof SpendsPageSchema>;

export const SpendsQuerySchema = z.object({
  budgetId: z.union([z.uuid(), z.literal('none')]).optional(),
  from: z.iso.date().optional(),
  knownAfter: z.iso.datetime().optional(),
  limit: z.coerce.number().int().min(1).max(200).default(50),
  before: cursor.optional(),
});
export type SpendsQuery = z.infer<typeof SpendsQuerySchema>;
