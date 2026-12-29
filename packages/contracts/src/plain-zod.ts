import { z } from 'zod';

/**
 * What the web build takes for `@hono/zod-openapi` (`apps/web/no-schema-docs.ts`).
 * There `.openapi()` files a schema under its name for the API's document, which the
 * browser never writes. The checks are the same: this file's tests are the schemas' own.
 */
Object.assign(z.ZodType.prototype, {
  openapi(this: unknown) {
    return this;
  },
});

export { z };
