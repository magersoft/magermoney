import { z } from '@hono/zod-openapi';
import {
  CurrencyCodeSchema,
  DecimalString,
  IsoDateSchema,
  PositiveDecimalString,
} from './common.js';
import { versioned } from './edit.js';
export const RateDtoSchema = z
  .object({
    ...versioned,
    base: CurrencyCodeSchema,
    quote: z.literal('USD'),
    value: DecimalString,
    date: IsoDateSchema,
    source: z.enum(['api', 'manual']),
  })
  .openapi('Rate');
export type RateDto = z.infer<typeof RateDtoSchema>;
export const RatesQuerySchema = z.object({ date: IsoDateSchema.optional() });
/**
 * A period of rates, both ends included. The answer reaches back to the newest
 * row before `from` for each currency and source, so the first day has a rate.
 */
export const RateHistoryQuerySchema = z.object({ from: IsoDateSchema, to: IsoDateSchema });
/** The longest period one `/rates/history` request may ask for, both ends counted; a longer one is asked for in pieces. */
export const RATE_HISTORY_MAX_DAYS = 400;
export type RateHistoryQuery = z.infer<typeof RateHistoryQuerySchema>;
export const ManualRateInputSchema = z
  .object({ base: CurrencyCodeSchema, date: IsoDateSchema, value: PositiveDecimalString })
  .openapi('ManualRateInput');
export type ManualRateInput = z.infer<typeof ManualRateInputSchema>;
/**
 * What a user-triggered refresh did. `refreshed: false` is a success: the rates
 * on record were still fresh, so no provider was asked.
 */
export const RefreshRatesResultSchema = z
  .object({
    stored: z.number().int().min(0),
    refreshed: z.boolean(),
    refreshedAt: z.string().datetime(),
  })
  .openapi('RefreshRatesResult');
export type RefreshRatesResult = z.infer<typeof RefreshRatesResultSchema>;
export const DeleteManualRateQuerySchema = z.object({
  base: CurrencyCodeSchema,
  date: IsoDateSchema,
});
export type DeleteManualRateQuery = z.infer<typeof DeleteManualRateQuerySchema>;
