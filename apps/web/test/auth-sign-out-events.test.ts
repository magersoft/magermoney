import { afterEach, describe, expect, it, vi } from 'vitest';
import { AuthClient, type AuthChangeEvent, type Session } from '@supabase/supabase-js';

/**
 * What the auth SDK tells the app when a session ends, recorded against the
 * real auth client (the one `createClient` puts behind `.auth`; built directly
 * so no realtime socket is needed) with only `fetch` and storage replaced. The app's sign-out
 * handling rests on these facts (ADR 0011): if an upgrade of the SDK changes
 * them, this file is where it shows.
 */

const URL_ = 'http://127.0.0.1:54321';
const HOUR_S = 3600;

const nowS = () => Math.floor(Date.now() / 1000);

const storedSession = (expiresAt: number) => ({
  access_token: 'access-token',
  refresh_token: 'refresh-token',
  token_type: 'bearer',
  expires_in: HOUR_S,
  expires_at: expiresAt,
  user: {
    id: '99999999-9999-4999-8999-999999999999',
    aud: 'authenticated',
    app_metadata: {},
    user_metadata: {},
    created_at: '2026-01-01T00:00:00.000Z',
  },
});

const json = (status: number, body: unknown) =>
  new Response(status === 204 ? null : JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });

/** A client over a stored session, with `fetch` answering as `answer` decides. */
async function clientWith(
  expiresAt: number,
  answer: (url: string) => Response | Promise<Response>,
): Promise<{
  client: InstanceType<typeof AuthClient>;
  events: [AuthChangeEvent, Session | null][];
  requests: string[];
}> {
  // One key per client: clients sharing a key also share a BroadcastChannel,
  // and one test's sign-out would be heard by the next one's client.
  const storageKey = `auth-events-${crypto.randomUUID()}`;
  const memory = new Map<string, string>([[storageKey, JSON.stringify(storedSession(expiresAt))]]);
  const requests: string[] = [];
  const client = new AuthClient({
    url: `${URL_}/auth/v1`,
    storageKey,
    storage: {
      getItem: (k) => memory.get(k) ?? null,
      setItem: (k, v) => void memory.set(k, v),
      removeItem: (k) => void memory.delete(k),
    },
    autoRefreshToken: false,
    persistSession: true,
    detectSessionInUrl: false,
    fetch: async (input: RequestInfo | URL) => {
      const url = String(input instanceof Request ? input.url : input);
      requests.push(url);
      return answer(url);
    },
  });
  // Settles the stored session first, so only what follows is recorded.
  await client.getSession();
  const events: [AuthChangeEvent, Session | null][] = [];
  client.onAuthStateChange((event, session) => {
    events.push([event, session]);
  });
  await client.getSession(); // lets INITIAL_SESSION through
  events.length = 0;
  return { client, events, requests };
}

afterEach(() => {
  vi.useRealTimers();
});

describe('how the auth SDK reports the end of a session', () => {
  it('an explicit sign-out is SIGNED_OUT with no session', async () => {
    const { client, events } = await clientWith(nowS() + HOUR_S, () => json(204, null));

    await client.signOut();

    expect(events).toEqual([['SIGNED_OUT', null]]);
  });

  it('a sign-out with no connection still ends the session here, the same way', async () => {
    const { client, events } = await clientWith(nowS() + HOUR_S, () => {
      throw new TypeError('Failed to fetch');
    });

    const { error } = await client.signOut();

    // The server never heard of it, the device has forgotten the session anyway.
    expect(error).not.toBeNull();
    expect(events).toEqual([['SIGNED_OUT', null]]);
    expect((await client.getSession()).data.session).toBeNull();
  });

  it('a session the server no longer refreshes is SIGNED_OUT with no session too', async () => {
    const { client, events, requests } = await clientWith(nowS() + HOUR_S, (url) =>
      url.includes('grant_type=refresh_token')
        ? json(400, {
            code: 400,
            error_code: 'refresh_token_not_found',
            msg: 'Invalid Refresh Token: Refresh Token Not Found',
          })
        : json(500, {}),
    );
    // The access token runs out while the app is open; the next read refreshes it.
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(Date.now() + 2 * HOUR_S * 1000);

    const { data } = await client.getSession();

    expect(requests.some((u) => u.includes('grant_type=refresh_token'))).toBe(true);
    expect(data.session).toBeNull();
    // Indistinguishable from the explicit sign-out above: same event, same
    // (absent) session, no reason attached. Only the app knows which was which.
    expect(events).toEqual([['SIGNED_OUT', null]]);
  });
});
