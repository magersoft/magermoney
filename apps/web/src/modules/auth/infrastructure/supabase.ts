import { createClient, type Session, type SupabaseClient } from '@supabase/supabase-js';
import { authStorage, deviceSession, sessionKey } from './device-session';

let client: SupabaseClient | undefined;

const retrying = new EventTarget();
// GoTrue sends a string code, an OAuth error, or a numeric status and msg.
function providerError(body: Record<string, unknown> | null, status: number) {
  const nonempty = (value: unknown) => typeof value === 'string' && value.trim().length > 0;
  return (
    nonempty(body?.code) ||
    nonempty(body?.error_code) ||
    (nonempty(body?.error) && nonempty(body?.error_description)) ||
    (body?.code === status && nonempty(body.msg))
  );
}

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
      signal: AbortSignal.timeout(25_000),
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
        providerError(body, response.status) &&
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

/** Local data can be shown while the original request is still in flight.
 * Without a matching cache the guard must wait for the provider's answer. */
export async function readSession(
  cacheOwner?: () => Promise<string | undefined>,
): Promise<{ session: Session | null } | { owner: string }> {
  const provider = supabase()
    .auth.getSession()
    .then(({ data }) => data.session);
  if (!cacheOwner || !deviceSession()?.expired) return { session: await provider };

  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const delayed = new Promise<null>((resolve) => {
    timer = setTimeout(() => resolve(null), 3500);
    retrying.addEventListener('retry', () => resolve(null), { signal: controller.signal });
  });
  try {
    const session = await Promise.race([provider, delayed]);
    if (session) return { session };
    const owner = await cacheOwner();
    if (owner && deviceSession()?.user.id === owner) return { owner };
    return { session: await provider };
  } finally {
    clearTimeout(timer);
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
