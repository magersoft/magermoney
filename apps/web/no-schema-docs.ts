import { fileURLToPath, URL } from 'node:url';
import type { Plugin } from 'vite';

const CREATORS = /^import \{ createStandardJSONSchemaMethod, createToJSONSchemaMethod \} from .*$/m;
const DESCRIBES = /^ *inst\._zod\.processJSONSchema = .*;$/gm;

/**
 * zod's schemas without the code that describes them as JSON Schema. Every line stays
 * where it was, so an error report still finds its place in the source.
 */
export function withoutDescriptions(code: string): string {
  if (!CREATORS.test(code) || !code.match(DESCRIBES))
    throw new Error('zod describes its schemas in another way now: see no-schema-docs.ts');
  return code
    .replace(
      CREATORS,
      "const createToJSONSchemaMethod = () => () => { throw new Error('No JSON Schema in the web build'); }, createStandardJSONSchemaMethod = createToJSONSchemaMethod;",
    )
    .replace(DESCRIBES, '');
}

/**
 * Every schema of zod carries the code that describes it as JSON Schema, and
 * `@hono/zod-openapi` adds the one for the API's document. Only the API writes
 * documents: here both were 8 KB of the first file that nothing calls.
 */
export const noSchemaDocs = (): Plugin => ({
  name: 'no-schema-docs',
  apply: 'build',
  enforce: 'pre',
  config: () => ({
    resolve: {
      alias: {
        '@hono/zod-openapi': fileURLToPath(
          new URL('../../packages/contracts/src/plain-zod.ts', import.meta.url),
        ),
      },
    },
  }),
  transform(code, id) {
    if (id.endsWith('/zod/v4/classic/schemas.js'))
      return { code: withoutDescriptions(code), map: null };
  },
});
