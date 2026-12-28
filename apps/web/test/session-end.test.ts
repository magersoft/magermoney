import { testBinding } from './fixtures/privacy';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { effectScope } from 'vue';
import { dehydrate, onlineManager } from '@tanstack/vue-query';
import { sharedWithOtherTabs } from '../src/shared/api/other-tabs.js';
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
  getSession: vi.fn<() => Promise<{ data: { session: unknown } }>>(),
}));
const signOut = vi.fn(async () => {
  auth.listener?.('SIGNED_OUT', null);
  return { error: null };
});
vi.mock('@/modules/auth/infrastructure/auth-client', () => ({
  createClient: () => ({
    auth: {
      signOut,
      getSession: auth.getSession.mockImplementation(async () => ({
        data: { session: auth.session },
      })),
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
    binding: testBinding(),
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

  it('a delayed wake cannot reclaim the new owner’s parked write in memory or on the device', async () => {
    const { bindCacheToSession } = await import('../src/app/session-cache.js');
    const { privacy } = await start();
    const scope = effectScope();
    const store = useSessionStore();
    const previous = auth.session;
    const pending = Promise.withResolvers<{ data: { session: unknown } }>();
    let disk: string | undefined;
    const { persister } = sharedWithOtherTabs({
      get: async () => disk,
      update: async (_, change) => {
        disk = change(disk);
      },
    });
    const save = async () => {
      await persister.persistClient({
        buster: 'test',
        timestamp: Date.now(),
        clientState: dehydrate(queryClient),
      });
      return (await persister.restoreClient())?.clientState.mutations.length;
    };
    try {
      queryClient.clear();
      onlineManager.setOnline(false);
      await scope.run(() =>
        bindCacheToSession(queryClient, () => store.user?.id ?? null, Promise.resolve()),
      );
      auth.getSession.mockReturnValueOnce(pending.promise);
      const waking = privacy.resume();
      auth.session = identity('another', 'two', 2);
      auth.listener?.('SIGNED_IN', auth.session);
      const write = queryClient.getMutationCache().build(queryClient, {
        mutationKey: ['write'],
        networkMode: 'online',
        mutationFn: async () => undefined,
      });
      void write.execute({ ownerId: 'another' });
      await vi.waitFor(() => expect(write.state.isPaused).toBe(true));
      expect(await save()).toBe(1);
      pending.resolve({ data: { session: previous } });
      await waking;
      expect.soft(store.user?.id).toBe('another');
      expect.soft(queryClient.getMutationCache().getAll()).toHaveLength(1);
      expect(await save()).toBe(1);
    } finally {
      scope.stop();
      privacy.dispose();
      queryClient.clear();
      onlineManager.setOnline(true);
    }
  });

  it.each(['sign-out', 'newer wake'])('ignores a wake that finished after %s', async (event) => {
    const { privacy } = await start();
    try {
      const pending = Promise.withResolvers<{ data: { session: unknown } }>();
      auth.getSession.mockReturnValueOnce(pending.promise);
      const waking = privacy.resume();
      if (event === 'sign-out') await useSession().signOut();
      else await privacy.resume();
      pending.resolve({
        data: { session: event === 'sign-out' ? auth.session : identity('old', 'old', 1) },
      });
      await waking;
      expect(useSessionStore().user?.id).toBe(event === 'sign-out' ? undefined : OWNER);
    } finally {
      privacy.dispose();
    }
  });

  it('accepts a fresh check without a session id but does not carry it over a wake', async () => {
    const { privacy } = await start();
    try {
      auth.session = signedInAs(OWNER);
      auth.listener?.('SIGNED_IN', auth.session);
      await privacy.resume();
      expect(privacy.locked.value).toBe(true);
      expect(await privacy.unlock(async () => true)).toBe(true);
      expect(privacy.covered.value).toBe(false);
      await privacy.resume();
      expect(privacy.locked.value).toBe(true);
    } finally {
      privacy.dispose();
    }
  });

  it.each(['constructor', 'postMessage'])(
    'uses storage if BroadcastChannel fails in %s',
    async (where) => {
      vi.stubGlobal(
        'BroadcastChannel',
        class {
          constructor() {
            if (where === 'constructor') throw new Error('blocked');
          }
          postMessage() {
            throw new Error('closed');
          }
          close() {}
        },
      );
      try {
        const { privacy, rows } = await start();
        try {
          expect(await privacy.saveMask(true)).toBe(true);
          expect(await privacy.lockNow()).toBe(true);
          expect(rows.get(OWNER)).toMatchObject({ revision: 2, hidden: true, hideGeneration: 2 });
          expect(await privacy.unlock(async () => true)).toBe(true);
          rows.set(OWNER, { ...binding, revision: 3 });
          await privacy.resume();
          expect(privacy.locked.value).toBe(true);
        } finally {
          privacy.dispose();
        }
      } finally {
        vi.unstubAllGlobals();
      }
    },
  );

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

const key = 'sb-127-auth-token';
const SOMEONE_ELSE = '88888888-8888-4888-8888-888888888888';
/** The session as the SDK leaves it on the device. */
const signInOnDevice = (id: string) => {
  const claims = { sub: id, session_id: crypto.randomUUID(), exp: 4102444800 };
  localStorage.setItem(
    key,
    JSON.stringify({
      user: { id },
      access_token: ['x', btoa(JSON.stringify(claims)), 'x'].join('.'),
      refresh_token: 'fixture',
      expires_at: claims.exp,
    }),
  );
};

describe('"Sign out" in a tab that missed a change of person', () => {
  let removeClient: ReturnType<typeof vi.spyOn>;
  let announce: ReturnType<typeof vi.spyOn>;

  beforeEach(async () => {
    setActivePinia(createPinia());
    signOut.mockClear();
    const channel = await import('../src/modules/auth/infrastructure/sign-out-channel.js');
    announce = vi.spyOn(channel, 'announceSignOut').mockImplementation(() => undefined);
    auth.session = signedInAs(OWNER);
    removeClient = vi.spyOn(persister, 'removeClient').mockResolvedValue(undefined);
    await useSessionStore().init();
  });

  afterEach(() => {
    localStorage.removeItem(key);
    queryClient.clear();
    vi.restoreAllMocks();
  });

  it('leaves the next person’s session and writes, and follows them', async () => {
    signInOnDevice(SOMEONE_ELSE);

    expect(await useSession().signOut()).toBe(false);

    expect(signOut).not.toHaveBeenCalled();
    expect(removeClient).not.toHaveBeenCalled();
    expect(announce).not.toHaveBeenCalled();
    expect(useSessionStore().user?.id).toBe(SOMEONE_ELSE);
    expect(useSessionStore().lapsed).toBe(false);
  });

  it.each([OWNER, null])('signs its person out while the device holds %s', async (holder) => {
    if (holder) signInOnDevice(holder);

    expect(await useSession().signOut()).toBe(true);

    expect(signOut).toHaveBeenCalledOnce();
    expect(removeClient).toHaveBeenCalledOnce();
    expect(announce).toHaveBeenCalledOnce();
    expect(useSessionStore().user).toBeNull();
  });
});

describe('word of a sign-out that comes late', () => {
  let removeClient: ReturnType<typeof vi.spyOn>;
  let hear: () => void;

  beforeEach(async () => {
    setActivePinia(createPinia());
    // The channel is one per tab and keeps the listeners of the stores before this one.
    const channel = await import('../src/modules/auth/infrastructure/sign-out-channel.js');
    vi.spyOn(channel, 'onSignOutElsewhere').mockImplementation((listener) => (hear = listener));
    auth.session = signedInAs(OWNER);
    removeClient = vi.spyOn(persister, 'removeClient').mockResolvedValue(undefined);
    await useSessionStore().init();
    holding();
  });

  afterEach(() => {
    localStorage.removeItem(key);
    queryClient.clear();
    vi.restoreAllMocks();
  });

  it('clears nothing once the tab follows whoever has signed in since', async () => {
    signInOnDevice(OWNER);

    hear();
    await new Promise((r) => setTimeout(r, 0));

    expect(removeClient).not.toHaveBeenCalled();
    expect(queryClient.getQueryData(UNSAVED_KEY)).toHaveLength(1);
    expect(queryClient.getMutationCache().getAll()).toHaveLength(1);
  });

  it.each([null, SOMEONE_ELSE])(
    'clears the tab of the person who signed out while the device holds %s',
    async (now) => {
      if (now) signInOnDevice(now);
      const signsOut = vi.spyOn(persister.shared, 'signsOut');

      hear();
      await vi.waitFor(() => expect(removeClient).toHaveBeenCalledOnce());
      expect(signsOut).not.toHaveBeenCalled();

      expect(queryClient.getQueryData(UNSAVED_KEY)).toBeUndefined();
      expect(queryClient.getMutationCache().getAll()).toEqual([]);
    },
  );
});
