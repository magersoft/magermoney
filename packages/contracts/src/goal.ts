import { z } from '@hono/zod-openapi';
import {
  CurrencyCodeSchema,
  DecimalString,
  IsoDateSchema,
  MarkColorSchema,
  MarkEmojiSchema,
  PositiveDecimalString,
} from './common.js';
import { versioned } from './edit.js';

const targetRule = z
  .discriminatedUnion('kind', [
    z.object({ kind: z.literal('expenses'), months: z.int().positive().max(1200) }),
    z.object({
      kind: z.literal('income'),
      sourceId: z.uuid(),
      percent: PositiveDecimalString.refine((v) =>
        /^(?:0*100(?:\.0+)?|0*\d{1,2}(?:\.\d+)?)$/.test(v),
      ),
    }),
  ])
  .nullable()
  .optional();

export const GoalDtoSchema = z
  .object({
    id: z.uuid(),
    ...versioned,
    name: z.string(),
    /** Read as any string: a goal written before the emoji rule may hold something else. */
    icon: z.string().nullable(),
    /** Defaults to none, so a response from an API that predates it still parses. */
    color: MarkColorSchema.nullable().default(null),
    targetAmount: DecimalString,
    targetRule,
    currency: CurrencyCodeSchema,
    targetDate: IsoDateSchema.nullable(),
    /** Stamped by the server when the goal is first funded; never sent by the client. */
    achievedAt: z.iso.datetime().nullable(),
    archivedAt: z.iso.datetime().nullable(),
    sortOrder: z.number().int(),
  })
  .openapi('Goal');
export type GoalDto = z.infer<typeof GoalDtoSchema>;

const goalFields = {
  name: z.string().trim().min(1).max(60),
  icon: MarkEmojiSchema.nullable().optional(),
  color: MarkColorSchema.nullable().optional(),
  targetAmount: PositiveDecimalString,
  targetRule,
  currency: CurrencyCodeSchema,
  targetDate: IsoDateSchema.nullable().optional(),
};

export const GoalInputSchema = z
  .object({
    ...goalFields,
    /** Accounts to fund it from the start: all of them are linked, or the goal is not made. */
    sharedWith: z.record(z.uuid(), z.array(z.uuid())).optional(),
    accountIds: z.array(z.uuid()).max(200).optional(),
  })
  .openapi('GoalInput');
export type GoalInput = z.infer<typeof GoalInputSchema>;

/**
 * `achievedAt` is here only so a goal can be re-opened by hand — the server
 * stamps it, and a falling rate never clears it.
 */
export const UpdateGoalInputSchema = z
  .object({
    ...goalFields,
    sortOrder: z.int32(),
    achievedAt: z.iso.datetime().nullable(),
    archivedAt: z.iso.datetime().nullable(),
    /**
     * With `archivedAt`: the accounts the person was told go free. If the goal has another one
     * by then, it stays, and is answered with as after any change since (ADR 0031).
     */
    releases: z.array(z.uuid()).max(1000),
  })
  .partial()
  .openapi('UpdateGoalInput');
export type UpdateGoalInput = z.infer<typeof UpdateGoalInputSchema>;
