import { describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import { depsFromEnv } from '../src/bootstrap.js';
import { assertJwtConfigured, loadEnv } from '../src/shared/env.js';
import { testDeps } from './helpers/deps.js';

const base = {
  DATABASE_URL: 'postgresql://postgres:postgres@127.0.0.1:1/postgres',
  CRON_SECRET: 'cron-secret',
};

describe('env', () => {
  it.each([undefined, '', '  '])('defaults to port 3000 for PORT=%j', (PORT) => {
    expect(loadEnv({ ...base, PORT }).PORT).toBe(3000);
  });

  it.each(['1', '3197', '65535'])('accepts PORT=%s', (PORT) => {
    expect(loadEnv({ ...base, PORT }).PORT).toBe(Number(PORT));
  });

  it.each(['invalid', '0', '-1', '65536', '3.5', '0xBB8', '3e3'])(
    'rejects PORT=%s with a configuration error',
    (PORT) => {
      expect(() => loadEnv({ ...base, PORT })).toThrow(/PORT.*whole number from 1 to 65535/s);
    },
  );

  it('loads without SUPABASE_JWT_SECRET when SUPABASE_URL provides JWKS', () => {
    const env = loadEnv({ ...base, SUPABASE_URL: 'http://127.0.0.1:54321' });
    expect(env.SUPABASE_JWT_SECRET).toBeUndefined();
    expect(() => assertJwtConfigured(env)).not.toThrow();
  });

  it('accepts the HS256 secret alone', () => {
    const env = loadEnv({ ...base, SUPABASE_JWT_SECRET: 'a'.repeat(32) });
    expect(() => assertJwtConfigured(env)).not.toThrow();
  });

  it('refuses to boot when neither verification source is configured', () => {
    expect(() => assertJwtConfigured(loadEnv({ ...base }))).toThrow(/SUPABASE_URL/);
  });

  it('parses CORS_ORIGINS as a trimmed list and defaults to the dev origin', () => {
    expect(loadEnv({ ...base }).CORS_ORIGINS).toEqual([
      'http://localhost:5173',
      'http://127.0.0.1:5173',
    ]);
    expect(loadEnv({ ...base, CORS_ORIGINS: 'https://a.dev, https://b.dev' }).CORS_ORIGINS).toEqual(
      ['https://a.dev', 'https://b.dev'],
    );
  });

  it('reads ALLOW_VERCEL_PREVIEWS as a boolean, off by default', () => {
    expect(loadEnv({ ...base }).ALLOW_VERCEL_PREVIEWS).toBe(false);
    expect(loadEnv({ ...base, ALLOW_VERCEL_PREVIEWS: 'true' }).ALLOW_VERCEL_PREVIEWS).toBe(true);
  });
});

it.each(['development', 'test', 'production'])(
  'serves API docs only outside production (%s)',
  async (NODE_ENV) => {
    const env = loadEnv({ ...base, NODE_ENV, SUPABASE_JWT_SECRET: 'a'.repeat(32) });
    // Keep the real bootstrap decision, but serve requests with the in-memory catalogue.
    const { exposeDocs } = depsFromEnv(env);
    const app = createApp(testDeps({ exposeDocs }));
    for (const path of ['/docs', '/openapi.json'])
      expect((await app.request(path)).status).toBe(NODE_ENV === 'production' ? 404 : 200);
  },
);
