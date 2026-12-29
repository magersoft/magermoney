import { fileURLToPath, URL } from 'node:url';
import type { Plugin } from 'vite';

/* Each is one whole statement alone on its line: whatever else stood there would go with it. */
const CREATORS =
  /^import \{ createStandardJSONSchemaMethod, createToJSONSchemaMethod \} from "\.\.\/core\/to-json-schema\.js";$/gm;
const DESCRIBES =
  /^ *inst\._zod\.processJSONSchema = \(ctx, json, params\) => processors\.\w+\(inst, ctx, json, params\);$/gm;
/** One for each kind of schema in zod 4.6.2. */
const KINDS = 41;

const changed = () =>
  new Error('zod describes its schemas in another way now: see no-schema-docs.ts');
const count = (code: string, what: RegExp) => code.match(what)?.length ?? 0;

/**
 * zod's schemas without the code that describes them as JSON Schema. Every line stays
 * where it was, so an error report still finds its place in the source. A zod written
 * in any other way stops the build: look at what has changed before the numbers here.
 */
export function withoutDescriptions(code: string): string {
  if (
    count(code, CREATORS) !== 1 ||
    count(code, DESCRIBES) !== KINDS ||
    count(code, /processJSONSchema/g) !== KINDS
  )
    throw changed();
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
export const noSchemaDocs = (): Plugin => {
  let met = false;
  return {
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
      if (!id.endsWith('/zod/v4/classic/schemas.js')) return;
      met = true;
      return { code: withoutDescriptions(code), map: null };
    },
    buildEnd(error) {
      if (!error && !met) throw changed();
    },
  };
};
