/**
 * Produces a Vercel Build Output API (v3) tree for the API.
 *
 * Zero-config `api/*` functions are discovered before the build command runs,
 * so a bundle written by the build command was never picked up. Writing the
 * output tree directly makes the deployment deterministic: one Node function
 * (the esbuild bundle of `src/vercel-entry.ts`) and one rewrite. Crons stay in
 * `vercel.ts`: declaring them here as well makes Vercel reject the deployment
 * as a duplicated cron job.
 */
import { build } from 'esbuild';
import { mkdir, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

const out = join(process.cwd(), '.vercel', 'output');
const fn = join(out, 'functions', 'api.func');

/** An error report names it, and `scripts/where.ts` rebuilds the bundle from it (ADR 0032). */
const release = process.env.VERCEL_GIT_COMMIT_SHA?.trim() ?? '';
if (!release && process.env.SENTRY_DSN)
  console.warn('VERCEL_GIT_COMMIT_SHA is not set: error reports will not name a version.');

await rm(out, { recursive: true, force: true });
await mkdir(fn, { recursive: true });

await build({
  entryPoints: ['src/vercel-entry.ts'],
  bundle: true,
  platform: 'node',
  format: 'esm',
  target: 'node24',
  outfile: join(fn, 'index.mjs'),
  banner: {
    js: "import { createRequire } from 'node:module'; const require = createRequire(import.meta.url);",
  },
  define: { __RELEASE__: JSON.stringify(release) },
  // Next to the function and not in it: `ERROR_MAPS` is set by `scripts/where.ts` alone.
  sourcemap: process.env.ERROR_MAPS === '1' ? 'external' : false,
  logLevel: 'info',
});

await writeFile(
  join(fn, '.vc-config.json'),
  JSON.stringify(
    {
      runtime: 'nodejs24.x',
      handler: 'index.mjs',
      launcherType: 'Nodejs',
      supportsResponseStreaming: true,
    },
    null,
    2,
  ),
);

await writeFile(
  join(out, 'config.json'),
  JSON.stringify(
    {
      version: 3,
      routes: [{ src: '/(.*)', dest: '/api' }],
    },
    null,
    2,
  ),
);

console.log(`Build Output API tree written to ${out}`);
