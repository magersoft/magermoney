import { it, expect } from 'vitest';
import { createApp } from '../src/app.js';
import { memoryRepos, testDeps } from './helpers/deps.js';
import { authed, UID, OTHER } from './helpers/http.js';

it('only reads the signed-in person’s legacy months', async () => {
  const repos = memoryRepos();
  const app = createApp(testDeps({ repos }));
  const path = '/legacy-income';
  expect((await app.request(path)).status).toBe(401);
  const row = { month: '2019-09-01', usd: '0', eur: '0', rub: '0', usdRub: '80', eurUsd: '1.25' };
  repos.inflows.legacyMonths.set(UID, [row]);
  expect(await (await authed(app, 'GET', path)).json()).toEqual([row]);
  expect(await (await authed(app, 'GET', path, undefined, OTHER)).json()).toEqual([]);
  expect((await authed(app, 'POST', path, row)).status).toBe(404);
});
