import { fileURLToPath, URL } from 'node:url';
import { defineConfig } from 'vitest/config';

const include = ['test/**/*.test.ts'];

/** The API reads the schemas with `@hono/zod-openapi`, the web build without it: both check alike. */
export default defineConfig({
  test: {
    fsModuleCachePath: fileURLToPath(new URL('./node_modules/.vitest-cache', import.meta.url)),
    projects: [
      { test: { name: 'api', include } },
      {
        resolve: {
          alias: {
            '@hono/zod-openapi': fileURLToPath(new URL('./src/plain-zod.ts', import.meta.url)),
          },
        },
        test: { name: 'web', include },
      },
    ],
  },
});
