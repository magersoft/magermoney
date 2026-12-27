import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createPinia, setActivePinia } from 'pinia';
import type { AuthChangeEvent } from '@supabase/supabase-js';

/**
 * The auth SDK reports every end of a session the same way — `SIGNED_OUT`, no
 * session, no reason (`auth-sign-out-events.test.ts`). Only the app knows when
 * the person pressed "Sign out". That, and nothing else, clears the device.
 */

type Listener = (event: AuthChangeEvent, session: unknown) => void;
const auth = vi.hoisted(() => ({
  listener: undefined as ((event: string, session: unknown) => void) | undefined,
  session: null as unknown,
}));
const signOut = vi.fn(async () => {
  auth.listener?.('SIGNED_OUT', null);
  return { error: null };
});
vi.mock('@supabase/supabase-js', () => ({
  createClient: () => ({
    auth: {
      signOut,
      getSession: async () => ({ data: { session: auth.session } }),
      onAuthStateChange: (listener: Listener) => {
        auth.listener = listener as (event: string, session: unknown) => void;
        return { data: { subscription: { unsubscribe: () => undefined } } };
      },
    },
  }),
}));

const { persister, queryClient } = await import('../src/app/query.js');
const { useSession } = await import('../src/modules/auth/application/use-session.js');
const { useSessionStore } = await import('../src/modules/auth/infrastructure/session-store.js');
const { SIGN_OUT_CHANNEL } = await import('../src/modules/auth/infrastructure/sign-out-channel.js');
const { UNSAVED_KEY } = await import('../src/shared/api/unsaved-writes.js');

const OWNER = '99999999-9999-4999-8999-999999999999';
const signedInAs = (id: string) => ({ user: { id, email: null }, access_token: 'token' });

/** What the device holds for the person: an unsaved write, and a write waiting to go out. */
function holding(): void {
  queryClient.setQueryData(UNSAVED_KEY, [{ id: 'w', variables: { ownerId: OWNER } }]);
  void queryClient
    .getMutationCache()
    .build(queryClient, { mutationFn: () => new Promise(() => undefined) })
    .execute({ ownerId: OWNER })
    .catch(() => undefined);
}

describe('the end of a session', () => {
  let removeClient: ReturnType<typeof vi.spyOn>;

  beforeEach(async () => {
    setActivePinia(createPinia());
    auth.session = signedInAs(OWNER);
    removeClient = vi.spyOn(persister, 'removeClient').mockResolvedValue(undefined);
    await useSessionStore().init();
    holding();
  });

  afterEach(() => {
    queryClient.clear();
    vi.restoreAllMocks();
  });

  it('when the session lapses, leaves the person’s writes and unsaved list on the device', async () => {
    expect(useSessionStore().user?.id).toBe(OWNER);

    auth.listener?.('SIGNED_OUT', null);
    await new Promise((r) => setTimeout(r, 0));

    expect(useSessionStore().user).toBeNull();
    expect(queryClient.getQueryData(UNSAVED_KEY)).toHaveLength(1);
    expect(queryClient.getMutationCache().getAll()).toHaveLength(1);
    expect(removeClient).not.toHaveBeenCalled();
  });

  it('when the person signs out, clears all of it', async () => {
    await useSession().signOut();

    expect(signOut).toHaveBeenCalledOnce();
    expect(useSessionStore().user).toBeNull();
    expect(queryClient.getQueryData(UNSAVED_KEY)).toBeUndefined();
    expect(queryClient.getMutationCache().getAll()).toEqual([]);
    expect(removeClient).toHaveBeenCalled();
  });

  it('when the person signs out in another tab, clears this one too', async () => {
    // Another tab hears this tab's SDK say SIGNED_OUT — and, from the app, that it was the person.
    auth.listener?.('SIGNED_OUT', null);
    const otherTab = new BroadcastChannel(SIGN_OUT_CHANNEL);
    otherTab.postMessage('signed-out');
    otherTab.close();

    await vi.waitFor(() => expect(removeClient).toHaveBeenCalled());
    expect(queryClient.getQueryData(UNSAVED_KEY)).toBeUndefined();
    expect(queryClient.getMutationCache().getAll()).toEqual([]);
  });

  it('tells the other tabs when the person signs out here', async () => {
    const heard = vi.fn();
    const otherTab = new BroadcastChannel(SIGN_OUT_CHANNEL);
    otherTab.onmessage = heard;

    await useSession().signOut();

    await vi.waitFor(() => expect(heard).toHaveBeenCalledOnce());
    otherTab.close();
  });
});

/**
 * The app has to say why the person is looking at the sign-in screen, and the
 * SDK will not tell it (`auth-sign-out-events.test.ts`). A session that ended
 * without the person signing out here is a lapse; that is all `lapsed` says.
 */
describe('telling a lapse from a sign-out', () => {
  beforeEach(async () => {
    setActivePinia(createPinia());
    auth.session = signedInAs(OWNER);
    vi.spyOn(persister, 'removeClient').mockResolvedValue(undefined);
    await useSessionStore().init();
  });

  afterEach(() => {
    queryClient.clear();
    vi.restoreAllMocks();
  });

  it('marks a session that ended without the person signing out as lapsed', () => {
    expect(useSessionStore().lapsed).toBe(false);

    auth.listener?.('SIGNED_OUT', null);

    expect(useSessionStore().user).toBeNull();
    expect(useSessionStore().lapsed).toBe(true);
  });

  it('does not call it a lapse when the person signs out here', async () => {
    await useSession().signOut();

    expect(useSessionStore().user).toBeNull();
    expect(useSessionStore().lapsed).toBe(false);
  });

  it('calls it a lapse however the person went missing, not only on the SDK event', () => {
    // Reading the token can find the session gone before the SDK says so.
    useSessionStore().user = null;

    expect(useSessionStore().lapsed).toBe(true);
  });

  it('is no longer lapsed once someone signs in', () => {
    auth.listener?.('SIGNED_OUT', null);
    expect(useSessionStore().lapsed).toBe(true);

    auth.listener?.('SIGNED_IN', signedInAs(OWNER));

    expect(useSessionStore().lapsed).toBe(false);
  });

  it('takes back the lapse when another tab says the person signed out there', async () => {
    // That tab's SDK is heard first, as an end nobody here asked for.
    auth.listener?.('SIGNED_OUT', null);
    expect(useSessionStore().lapsed).toBe(true);

    const otherTab = new BroadcastChannel(SIGN_OUT_CHANNEL);
    otherTab.postMessage('signed-out');
    otherTab.close();

    await vi.waitFor(() => expect(useSessionStore().lapsed).toBe(false));
  });

  it('calls the next end a lapse again after the person signed out and back in', async () => {
    await useSession().signOut();
    auth.listener?.('SIGNED_IN', signedInAs(OWNER));

    auth.listener?.('SIGNED_OUT', null);

    expect(useSessionStore().lapsed).toBe(true);
  });
});

describe('privacy follows the provider without taking over session or queue cleanup', () => {
  const identity = (id: string, sessionId: string, serial: number) => ({
    user: { id },
    access_token: [
      'x',
      btoa(JSON.stringify({ sub: id, session_id: sessionId, iat: serial })),
      'x',
    ].join('.'),
  });
  const binding = {
    version: 1,
    owner: OWNER,
    hidden: true,
    hideGeneration: 1,
    revision: 1,
    binding: { method: 'test' },
  };

  beforeEach(async () => {
    setActivePinia(createPinia());
    // Each test creates a fresh Pinia. Do not retain it in the tab's singleton listener.
    const channel = await import('../src/modules/auth/infrastructure/sign-out-channel.js');
    vi.spyOn(channel, 'onSignOutElsewhere').mockImplementation(() => undefined);
    auth.session = identity(OWNER, 'one', 1);
    vi.spyOn(persister, 'removeClient').mockResolvedValue(undefined);
    await useSessionStore().init();
    holding();
  });

  afterEach(() => {
    queryClient.clear();
    vi.restoreAllMocks();
  });

  async function start() {
    const { bindPrivacy } = await import('../src/app/privacy.js');
    const rows = new Map<string, unknown>([[OWNER, binding]]);
    const privacy = bindPrivacy(useSession(), {
      get: async (owner) => rows.get(owner),
      async update(owner, change) {
        rows.set(owner, change(rows.get(owner)));
      },
    });
    await vi.waitFor(() => expect(privacy.enabled.value).toBe(true));
    expect(await privacy.unlock(async () => true)).toBe(true);
    return { privacy, rows };
  }

  it('distinguishes a refreshed token, a missed new session, and a direct switch', async () => {
    const { privacy } = await start();
    try {
      auth.session = identity(OWNER, 'one', 2);
      auth.listener?.('TOKEN_REFRESHED', auth.session);
      expect(privacy.covered.value).toBe(false);
      window.dispatchEvent(new Event('pagehide'));
      expect(privacy.covered.value).toBe(true);
      auth.session = identity(OWNER, 'two', 3);
      window.dispatchEvent(new Event('pageshow'));
      await vi.waitFor(() => expect(privacy.locked.value).toBe(true));
      await vi.waitFor(async () => expect(await privacy.unlock(async () => true)).toBe(true));
      auth.session = identity('another', 'three', 4);
      auth.listener?.('SIGNED_IN', auth.session);
      expect(privacy.covered.value).toBe(true);
      await vi.waitFor(() => expect(privacy.masked.value).toBe(false));
      expect(privacy.enabled.value).toBe(false);
    } finally {
      privacy.dispose();
    }
  });

  it.each(['lapse', 'sign-out'])('leaves auth and parked writes alone until %s', async (end) => {
    const { privacy, rows } = await start();
    try {
      const current = useSessionStore().user;
      let passedToken = false;
      const session = auth.session as { access_token: string };
      useSessionStore().$onAction(({ args }) => {
        if (args.some((arg) => arg === session.access_token)) passedToken = true;
      });
      const write = queryClient.getMutationCache().getAll()[0];
      expect(write).toBeDefined();
      await privacy.lockNow();
      expect(privacy.locked.value).toBe(true);
      expect(useSessionStore().user).toBe(current);
      expect(passedToken).toBe(false);
      expect(queryClient.getMutationCache().getAll()[0]).toBe(write);
      expect(queryClient.getQueryData(UNSAVED_KEY)).toHaveLength(1);
      expect(persister.removeClient).not.toHaveBeenCalled();
      expect(await privacy.unlock(async () => true)).toBe(true);
      if (end === 'lapse') auth.listener?.('SIGNED_OUT', null);
      else await useSession().signOut();
      expect(privacy.covered.value).toBe(true);
      expect(useSessionStore().lapsed).toBe(end === 'lapse');
      expect(queryClient.getMutationCache().getAll()).toHaveLength(end === 'lapse' ? 1 : 0);
      expect(rows.get(OWNER)).toEqual({ ...binding, revision: 2 });
      auth.listener?.('SIGNED_IN', auth.session);
      await vi.waitFor(() => expect(privacy.enabled.value).toBe(true));
      expect(privacy.locked.value).toBe(true);
    } finally {
      privacy.dispose();
    }
  });
});
