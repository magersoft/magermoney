import { createClient, type Session, type SupabaseClient } from '@supabase/supabase-js';
import { authStorage, deviceSession, sessionKey } from './device-session';

let client: SupabaseClient | undefined;

const retrying = new EventTarget();
const rejected = new Set([
  'refresh_token_not_found',
  'refresh_token_already_used',
  'session_not_found',
  'session_expired',
  'user_not_found',
  'user_banned',
  'invalid_grant',
]);

/**
 * auth-js 2.116 discards expired sessions on non-retryable errors, including
 * 429 and some HTML responses. Only a definite refusal should reach that
 * branch. A transport failure leaves rotation and backoff with the SDK.
 */
export const authFetch: typeof fetch = async (input, init) => {
  const url = new URL(input instanceof Request ? input.url : input);
  if (
    !url.pathname.endsWith('/auth/v1/token') ||
    url.searchParams.get('grant_type') !== 'refresh_token'
  )
    return fetch(input, init);

  const before = deviceSession();
  try {
    const response = await fetch(input, {
      ...init,
      redirect: 'error',
      signal: AbortSignal.timeout(3500),
    });
    if (response.status < 500 && response.status !== 429) {
      const body = await response.clone().json();
      if (
        response.ok &&
        body?.access_token &&
        body?.refresh_token &&
        body?.expires_in &&
        body?.user?.id
      )
        return response;
      if (
        [400, 401, 403].includes(response.status) &&
        rejected.has(body?.error_code ?? body?.code ?? body?.error) &&
        before?.sessionId === deviceSession()?.sessionId
      )
        return response;
    }
  } catch {
    // Includes redirects, timeouts, an unreachable host and non-JSON portals.
  }
  if (before?.expired) retrying.dispatchEvent(new Event('retry'));
  throw new TypeError('Session refresh unavailable');
};

/** Let local readers proceed on the first failure, before the SDK retry loop ends. */
export async function readSession(): Promise<Session | null> {
  const controller = new AbortController();
  const unavailable = new Promise<null>((resolve) => {
    retrying.addEventListener('retry', () => resolve(null), { signal: controller.signal });
  });
  try {
    return await Promise.race([
      supabase()
        .auth.getSession()
        .then(({ data }) => data.session),
      unavailable,
    ]);
  } finally {
    controller.abort();
  }
}

/**
 * The auth provider. PKCE because the app is a public client: the code that
 * comes back in the URL is worthless without the verifier this client kept, so
 * a link forwarded to someone else cannot sign them in.
 *
 * `detectSessionInUrl` is off because the callback screen does the exchange
 * itself. Left on, the client would consume the code during the session read
 * that happens before mount, and the callback would then exchange a spent code
 * and show a failure for a sign-in that actually worked.
 *
 * Built on first use rather than at import: constructing it opens a realtime
 * transport and demands configuration, and a module that merely imports the
 * auth module's public API should pay for neither.
 */
export function supabase(): SupabaseClient {
  client ??= createClient(
    import.meta.env.VITE_SUPABASE_URL,
    import.meta.env.VITE_SUPABASE_ANON_KEY,
    {
      global: { fetch: authFetch },
      auth: {
        flowType: 'pkce',
        storageKey: sessionKey,
        storage: authStorage(),
        persistSession: true,
        autoRefreshToken: true,
        detectSessionInUrl: false,
      },
    },
  );
  return client;
}
