import { describe, expect, it } from 'vitest';
import type { z } from '@hono/zod-openapi';
import * as contracts from '../src/index.js';

/**
 * An edit names only what it changes, and the web sends no more than that. A
 * default on a field of an update is a value nobody sent: renaming an asset
 * took it out of the total that way.
 */
const updates = Object.entries(contracts).filter(([name]) =>
  /^Update\w*InputSchema$/.test(name),
) as unknown as [string, z.ZodObject][];

describe('an edit', () => {
  it('is looked for in every module that has one', () => {
    expect(updates.map(([name]) => name).sort()).toEqual([
      'UpdateAccountInputSchema',
      'UpdateAssetInputSchema',
      'UpdateBalanceInputSchema',
      'UpdateBudgetInputSchema',
      'UpdateExpenseCategoryInputSchema',
      'UpdateExpenseInputSchema',
      'UpdateGoalInputSchema',
      'UpdateIncomeSourceInputSchema',
      'UpdateInflowInputSchema',
      'UpdateProfileInputSchema',
      'UpdateSpendInputSchema',
      'UpdateTransferInputSchema',
      'UpdateValuationInputSchema',
    ]);
  });

  it.each(updates)('%s adds no field that was not sent', (_name, schema) => {
    expect(schema.parse({})).toEqual({});
    /* The same field by field: an absent one is absent, whatever is beside it. */
    for (const [field, type] of Object.entries(schema.shape))
      expect([field, (type as z.ZodType).safeParse(undefined).data]).toEqual([field, undefined]);
  });
});
