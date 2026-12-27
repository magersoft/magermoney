import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { FullConfig } from '@playwright/test';
import { client, recoverTrackedLocalUsers } from './demo-user';
import { localEnvironment, previewDirectory } from './environment';

function localGet(url: string, headers?: HeadersInit) {
  return fetch(url, { headers, redirect: 'error', signal: AbortSignal.timeout(5_000) });
}

export default async function setup(config: FullConfig) {
  const [[reporter] = []] = config.reporter;
  if (
    config.reporter.length !== 1 ||
    reporter !== join(import.meta.dirname, 'reporter.ts') ||
    config.projects.some(
      ({ use }) =>
        use.trace !== 'off' ||
        use.screenshot !== 'off' ||
        use.video !== 'off' ||
        use.contextOptions?.recordVideo ||
        use.contextOptions?.recordHar,
    )
  ) {
    throw new Error('E2E requires the configured private reporter with browser capture off');
  }

  const { api, auth, web, anonKey } = localEnvironment();
  const [health, settings, worker] = await Promise.all([
    localGet(api + '/health', { Origin: web }),
    localGet(auth + '/auth/v1/settings', { apikey: anonKey }),
    localGet(web + '/sw.js'),
  ]);
  if (
    !health.ok ||
    health.headers.get('access-control-allow-origin') !== web ||
    (await health.json()).ok !== true
  )
    throw new Error('Local API preflight failed');
  if (!settings.ok || (await settings.json()).external?.email !== true)
    throw new Error('Local Auth preflight failed');
  // The second name is all that is left of Workbox in our own minified worker;
  // the first is in the generated one of the releases before TASK-145.
  if (!worker.ok || !/precacheAndRoute|precache-v2/.test(await worker.text()))
    throw new Error('Built PWA service worker missing');

  // Preview serves this directory from the current checkout. Reject an old
  // build with different endpoints or Auth credentials before making a user.
  const assets = join(import.meta.dirname, '../..', previewDirectory(), 'assets');
  const chunks = (await readdir(assets)).filter((file) => file.endsWith('.js'));
  const scripts = await Promise.all(chunks.map((file) => readFile(join(assets, file), 'utf8')));
  for (const value of [api, auth, anonKey]) {
    if (!scripts.some((script) => script.includes(JSON.stringify(value)))) {
      throw new Error('The PWA build does not match the local test environment');
    }
  }

  await recoverTrackedLocalUsers(client('E2E_SUPABASE_SERVICE_ROLE_KEY'));
}
