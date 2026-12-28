import { describe, expect, it, vi } from 'vitest';

const created = vi.fn();
vi.mock('@supabase/supabase-js', () => ({
  AuthClient: class {
    constructor(options: unknown) {
      created(options);
    }
  },
}));

describe('the Supabase client', () => {
  it('builds only Auth once, with the original session, transport and PKCE options', async () => {
    vi.stubEnv('VITE_SUPABASE_URL', 'http://127.0.0.1:54321/');
    vi.stubEnv('VITE_SUPABASE_ANON_KEY', 'example');
    try {
      const { supabase, authFetch } =
        await import('../src/modules/auth/infrastructure/supabase.js');
      expect(supabase().auth).toBe(supabase().auth);
      expect(created).toHaveBeenCalledTimes(1);
      expect(created).toHaveBeenCalledWith(
        expect.objectContaining({
          url: 'http://127.0.0.1:54321/auth/v1',
          headers: { apikey: 'example', Authorization: 'Bearer example' },
          storageKey: 'sb-127-auth-token',
          storage: expect.any(Object),
          fetch: authFetch,
          flowType: 'pkce',
          detectSessionInUrl: false,
          persistSession: true,
          autoRefreshToken: true,
        }),
      );
    } finally {
      vi.unstubAllEnvs();
    }
  });
});
