// @vitest-environment node
import { afterEach, describe, expect, it, vi } from 'vitest';
import viteConfig from '../vite.config';

function version(command: 'build' | 'serve' = 'build') {
  const config = viteConfig({ command, mode: command === 'build' ? 'production' : 'development' });
  return config.define?.__APP_VERSION__;
}

describe('web build version', () => {
  afterEach(() => vi.unstubAllEnvs());

  it('injects the full deployment commit into the web bundle', () => {
    const sha = '0123456789abcdef0123456789abcdef01234567';
    vi.stubEnv('VERCEL_ENV', 'production');
    vi.stubEnv('VERCEL_GIT_COMMIT_SHA', sha);
    expect(version()).toBe(JSON.stringify(sha));
  });

  it('rejects a production build without a commit', () => {
    vi.stubEnv('VERCEL_ENV', 'production');
    vi.stubEnv('VERCEL_GIT_COMMIT_SHA', '');
    expect(() => version()).toThrow('VERCEL_GIT_COMMIT_SHA');
  });

  it('rejects a deployment even when Vercel system variables are disabled', () => {
    vi.stubEnv('REQUIRE_COMMIT_SHA', '1');
    vi.stubEnv('VERCEL_ENV', undefined);
    vi.stubEnv('VERCEL_GIT_COMMIT_SHA', undefined);
    expect(() => version()).toThrow('VERCEL_GIT_COMMIT_SHA');
  });

  it('works locally without deployment metadata', () => {
    vi.stubEnv('REQUIRE_COMMIT_SHA', undefined);
    vi.stubEnv('VERCEL_ENV', undefined);
    vi.stubEnv('VERCEL_GIT_COMMIT_SHA', undefined);
    expect(version()).toBe(JSON.stringify('local'));
    expect(version('serve')).toBe(JSON.stringify('local'));
  });
});
