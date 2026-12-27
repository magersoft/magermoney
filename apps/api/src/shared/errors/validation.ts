import type { Hook } from '@hono/zod-openapi';
import { FULL_CARD_NUMBER } from '@magermoney/contracts';
import type { AppEnv } from '../../app.js';

/**
 * The answer to a request its contract refuses, in the shape of every other
 * error. The app hands it to every module it routes. It names the field, so a
 * form can say the refusal where it belongs.
 */
export const refuseInvalid: Hook<unknown, AppEnv, string, unknown> = (result, c) => {
  if (result.success) return;
  const { issues } = result.error;
  const known = issues.find((i) => i.message === FULL_CARD_NUMBER);
  return c.json(
    {
      code: known ? FULL_CARD_NUMBER : 'VALIDATION',
      message: issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; '),
      field: (known ?? issues[0])?.path.join('.') || undefined,
    },
    400,
  );
};
