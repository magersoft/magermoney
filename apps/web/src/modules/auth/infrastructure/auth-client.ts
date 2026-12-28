import { AuthClient } from '@supabase/supabase-js';
import { authStorage, sessionKey } from './device-session';

/**
 * Use the same SDK's Auth client directly. All data goes through the API
 * (ADR 0004), so the web app needs neither the Supabase database and storage
 * clients nor a realtime connection. Keep the existing session and PKCE keys.
 */
export function createClient(fetch: typeof globalThis.fetch) {
  const key = import.meta.env.VITE_SUPABASE_ANON_KEY;
  const base = import.meta.env.VITE_SUPABASE_URL.replace(/\/+$/, '');
  if (!key) throw new Error('Missing Supabase public key');
  return {
    auth: new AuthClient({
      url: base + '/auth/v1',
      headers: { apikey: key, Authorization: `Bearer ${key}` },
      fetch,
      flowType: 'pkce',
      storageKey: sessionKey,
      storage: authStorage(),
      persistSession: true,
      autoRefreshToken: true,
      detectSessionInUrl: false,
    }),
  };
}
