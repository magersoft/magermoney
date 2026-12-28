/**
 * Which line of the source an error report is about (ADR 0032).
 *
 *   bun run where event.json                    an event, as the service gives it in JSON
 *   bun run where stack.txt --release <sha>     a stack copied from its page
 *   … --env-file <file>                         the VITE_* values of the deployment, for web;
 *                                               nothing else of the file is read
 *   … --environment production                  VERCEL_ENV of the deployment, if the event has none
 *
 * No source maps are ever uploaded: they are made here. The commit is taken out of
 * git into a folder of its own, built there as Vercel builds it, and the places are
 * read from the maps. A file of the web app has the hash of its text in its name, so
 * a build that came out another one is refused instead of giving a wrong line.
 */
import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import type { SourceMapPayload } from 'node:module';
import { buildValues, placesIn, sourceOf } from './places';

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    release: { type: 'string' },
    environment: { type: 'string' },
    'env-file': { type: 'string' },
  },
});

function stop(why: string): never {
  console.error(why);
  process.exit(1);
}

if (!positionals[0]) stop('Name a file with the event or the stack.');
const report = placesIn(readFileSync(positionals[0], 'utf8'));
const release = values.release ?? report.release ?? '';
if (!/^[0-9a-f]{40}$/.test(release)) stop('Name the commit: --release <the whole SHA>.');
if (!report.places.length) stop('There is no place in the code in it.');

const repository = join(import.meta.dirname, '../../..');
const root = realpathSync(mkdtempSync(join(tmpdir(), 'magermoney-where-')));
process.on('exit', () => rmSync(root, { recursive: true, force: true }));
process.on('SIGINT', () => process.exit(130));

const env: NodeJS.ProcessEnv = {
  ...process.env,
  VERCEL_GIT_COMMIT_SHA: release,
  VERCEL_ENV: values.environment ?? report.environment ?? 'production',
  HUSKY: '0',
};
/** What the tools say goes to the errors: the answer alone is on the output. */
const run = (command: string, args: string[], cwd: string, more?: NodeJS.ProcessEnv) =>
  execFileSync(command, args, { cwd, env: { ...env, ...more }, stdio: ['ignore', 2, 2] });

const archive = join(root, 'commit.tar');
run('git', ['archive', '--output', archive, release], repository);
run('tar', ['-xf', archive, '-C', root], root);
// The version the lockfile was written by.
const { packageManager } = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')) as {
  packageManager: string;
};
run('bunx', [packageManager, 'install', '--frozen-lockfile'], root);

const web = report.places.some(({ file }) => file !== 'index.mjs');
const api = report.places.some(({ file }) => file === 'index.mjs');
const built = {
  web: join(root, 'apps/web/dist'),
  api: join(root, 'apps/api/.vercel/output/functions/api.func'),
};
if (web)
  run(
    'bunx',
    ['vite', 'build', '--sourcemap', 'hidden'],
    join(root, 'apps/web'),
    values['env-file'] ? buildValues(readFileSync(values['env-file'], 'utf8')) : {},
  );
if (api)
  run('bun', ['run', 'scripts/build-vercel.ts'], join(root, 'apps/api'), { ERROR_MAPS: '1' });

let unknown = false;
for (const place of report.places) {
  const name = [place.file, place.line, place.column].filter(Boolean).join(':');
  const at = join(place.file === 'index.mjs' ? built.api : built.web, place.file);
  if (!existsSync(at)) {
    unknown = true;
    console.log(`${name}\n    no such file in this build`);
    continue;
  }
  const map = `${at}.map`;
  const source =
    existsSync(map) &&
    sourceOf(JSON.parse(readFileSync(map, 'utf8')) as SourceMapPayload, at, root, place);
  console.log(
    source
      ? `${source.file}:${source.line}:${source.column}\n    ${source.code}`
      : `${name}\n    not a line of a source`,
  );
}
if (unknown)
  stop(
    'The build came out another one. The VITE_* values and VERCEL_ENV have to be those of the deployment: --env-file, --environment.',
  );
