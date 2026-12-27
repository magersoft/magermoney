import { z } from '@hono/zod-openapi';
import { CurrencyCodeSchema } from './common.js';

export const ConnectCurrencyInputSchema = z
  .object({ code: CurrencyCodeSchema })
  .openapi('ConnectCurrencyInput');
export type ConnectCurrencyInput = z.infer<typeof ConnectCurrencyInputSchema>;

export const CurrencyCodeParamSchema = z.object({
  code: CurrencyCodeSchema.openapi({ param: { name: 'code', in: 'path' } }),
});
