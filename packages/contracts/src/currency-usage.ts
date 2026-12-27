import { z } from '@hono/zod-openapi';

const count = z.number().int().min(0);

/**
 * How many of a person's records still hold a currency, place by place. A
 * refusal to take the currency off the list carries it, so the screen can name
 * the places in its own language instead of leaving the person hunting.
 */
export const CurrencyUsageSchema = z
  .object({
    /** Accounts on the list; the archived ones are counted apart, because they are shown apart. */
    accounts: count,
    archivedAccounts: count,
    incomeSources: count,
    inflows: count,
    expenses: count,
    budgets: count,
    /** Goals and assets the app shows: a deleted one keeps its row and holds nothing. */
    goals: count,
    assets: count,
  })
  .openapi('CurrencyUsage');
export type CurrencyUsage = z.infer<typeof CurrencyUsageSchema>;
