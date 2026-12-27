// @vitest-environment node
import { execFile } from 'node:child_process';
import { existsSync, statSync } from 'node:fs';
import { createServer } from 'node:http';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { afterAll, beforeAll, beforeEach, expect, it } from 'vitest';

const run = promisify(execFile);
const script = fileURLToPath(new URL('../e2e/support/demo-user.ts', import.meta.url));
const syntheticEmail = 'demo-test-neighbor@magermoney.test';
const syntheticToken = 'synthetic-response-secret';
const id = 'fc2ee3c9-0033-4329-9094-32f5442c31aa';
const user = { id, email: syntheticEmail };
const requests: string[] = [];
const server = createServer((request, response) => {
  const route = `${request.method} ${request.url}`;
  requests.push(route);
  response.setHeader('content-type', 'application/json');
  if (route === 'POST /auth/v1/admin/users') return response.end(JSON.stringify(user));
  if (route === 'GET /auth/v1/admin/users/' + id) return response.end(JSON.stringify(user));
  if (route.startsWith('GET /auth/v1/admin/users?'))
    return response.end(JSON.stringify({ users: [user], aud: 'authenticated' }));
  if (route === 'POST /auth/v1/admin/generate_link')
    return response.end(JSON.stringify({ ...user, hashed_token: syntheticToken }));
  if (route === 'POST /auth/v1/verify')
    return response.end(
      JSON.stringify({
        user,
        access_token: syntheticToken,
        refresh_token: syntheticToken,
        expires_in: 3600,
      }),
    );
  if (route === 'DELETE /auth/v1/admin/users/' + id) return response.end(JSON.stringify(user));
  response.statusCode = 400;
  response.end(JSON.stringify({ message: `${syntheticEmail} ${syntheticToken}` }));
});
let url: string;

beforeAll(async () => {
  await new Promise<void>((ready) => server.listen(0, '127.0.0.1', ready));
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('Test server did not start');
  url = `http://127.0.0.1:${address.port}`;
});
beforeEach(() => {
  requests.length = 0;
});
afterAll(() => new Promise<void>((done) => server.close(() => done())));

async function cli(args: string[], webUrl = url) {
  try {
    const result = await run('bun', [script, ...args], {
      env: {
        ...process.env,
        E2E_SUPABASE_URL: url,
        E2E_SUPABASE_ANON_KEY: 'test-key',
        E2E_SUPABASE_SERVICE_ROLE_KEY: 'test-key',
        E2E_API_URL: url,
        E2E_BASE_URL: webUrl,
        E2E_EMAIL_PREFIX: 'demo-test-',
      },
    });
    return { ok: true, output: result.stdout + result.stderr };
  } catch (error) {
    const result = error as { stdout: string; stderr: string };
    return { ok: false, output: result.stdout + result.stderr };
  }
}

it('rejects a non-local web origin before creating or signing in a user', async () => {
  const result = await cli(['create', '--empty'], 'https://example.invalid');
  expect(result.ok).toBe(false);
  expect(requests).toEqual([]);
});

it.each(['session', 'delete'])(
  'refuses to %s an unregistered same-prefix user',
  async (command) => {
    const result = await cli([command, syntheticEmail]);
    expect(result.ok).toBe(false);
    expect(requests).toEqual([]);
  },
);

it('prints the session file path without credentials or email', async () => {
  const result = await cli(['create', '--empty']);
  const runId = result.output.match(/Run: (magermoney-demo-[a-zA-Z0-9]{6})/)?.[1];
  if (!runId) throw new Error('Creation did not print a run name');
  const dir = '/tmp/' + runId;
  try {
    expect(result.ok).toBe(true);
    expect(result.output.includes('@')).toBe(false);
    expect(result.output.includes(syntheticToken)).toBe(false);
    expect(result.output.includes(dir + '/storage-state.json')).toBe(true);
    expect(statSync(dir).mode & 0o777).toBe(0o700);
    expect(statSync(dir + '/user.json').mode & 0o777).toBe(0o600);
    expect(statSync(dir + '/storage-state.json').mode & 0o777).toBe(0o600);
    expect((await cli(['session', runId])).ok).toBe(true);
    expect(requests).toContain('GET /auth/v1/admin/users/' + id);
    expect((await cli(['delete', '../' + runId])).ok).toBe(false);
    expect(requests.some((route) => route.startsWith('DELETE'))).toBe(false);
  } finally {
    expect((await cli(['delete', runId])).ok).toBe(true);
  }
  expect(requests).toContain('DELETE /auth/v1/admin/users/' + id);
  expect(existsSync(dir)).toBe(false);
});

it('keeps API response bodies, emails and secrets out of failures', async () => {
  const result = await cli(['create']);
  expect(result.ok).toBe(false);
  expect(requests).toContain('GET /me');
  expect(result.output.includes(syntheticEmail)).toBe(false);
  expect(result.output.includes(syntheticToken)).toBe(false);
});
