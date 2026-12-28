import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createPinia, setActivePinia, disposePinia } from 'pinia';
import { watch } from 'vue';
import { bindPrivacy } from '../src/app/privacy';
import { useSession, useSessionStore } from '../src/modules/auth';
import * as channel from '../src/modules/auth/infrastructure/sign-out-channel';
import { testBinding } from './fixtures/privacy';

const key = 'sb-127-auth-token';
const owner = crypto.randomUUID();
const other = crypto.randomUUID();
const sessionId = crypto.randomUUID();
const stored = (id = owner, exp = 1, sid = sessionId) => ({
  user: { id },
  access_token: ['x', btoa(JSON.stringify({ sub: id, session_id: sid, exp })), 'x'].join('.'),
  refresh_token: 'fixture',
  expires_at: exp,
  token_type: 'bearer',
});
const save = (value: unknown) => localStorage.setItem(key, JSON.stringify(value));

const sdk = vi.hoisted(() => ({
  read: vi.fn(),
  event: vi.fn<(event: string, session: unknown) => void>() as (
    event: string,
    session: unknown,
  ) => void,
}));
vi.mock('@/modules/auth/infrastructure/auth-client', () => ({
  createClient: () => ({
    auth: {
      getSession: sdk.read,
      signOut: async () => ({ error: new Error('Refresh failed') }),
      onAuthStateChange: (listener: typeof sdk.event) => {
        sdk.event = listener;
        return { data: { subscription: { unsubscribe() {} } } };
      },
    },
  }),
}));

describe('local session after expiry', () => {
  let pinia: ReturnType<typeof createPinia>;
  beforeEach(() => {
    vi.spyOn(channel, 'onSignOutElsewhere').mockImplementation(() => undefined);
    pinia = createPinia();
    setActivePinia(pinia);
    vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
    sdk.read.mockResolvedValue({ data: { session: null }, error: new Error('Offline') });
    save(stored());
  });
  afterEach(() => {
    vi.useRealTimers();
    disposePinia(pinia);
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    localStorage.removeItem(key);
  });

  it.each(['startup', 'SIGNED_IN', 'TOKEN_REFRESHED'])(
    'trusts a fresh provider session despite a fast device clock on %s',
    async (event) => {
      vi.useFakeTimers({ toFake: ['Date'] });
      const fresh = stored(owner, Math.floor(Date.now() / 1000) + 3600);
      vi.setSystemTime(Date.now() + 7200000);
      vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(true);
      save(fresh);
      const session = useSession(async () => undefined);
      if (event === 'startup') sdk.read.mockResolvedValueOnce({ data: { session: fresh } });
      await session.whenReady();
      if (event !== 'startup') sdk.event(event, fresh);
      expect(session.user.value?.id).toBe(owner);
      expect(useSessionStore().localOnly).toBe(false);
    },
  );

  it.each([-10, 60])(
    'resumes immediately from the same local session with %s seconds left',
    async (seconds) => {
      vi.useFakeTimers();
      vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(true);
      const now = Math.floor(Date.now() / 1000);
      const fresh = stored(owner, now + 3600);
      save(fresh);
      sdk.read.mockResolvedValueOnce({ data: { session: fresh } });
      const session = useSession(async () => owner);
      await session.whenReady();
      const privacy = bindPrivacy(session, { get: async () => undefined, update: vi.fn() });
      try {
        await vi.advanceTimersByTimeAsync(0);
        expect(privacy.locked.value).toBe(false);
        save(stored(owner, now + seconds));
        const token = vi.spyOn(session, 'getAccessToken').mockReturnValue(new Promise(() => {}));
        const wake = privacy.resume();
        await vi.advanceTimersByTimeAsync(4100);
        await wake;
        expect(privacy.failed.value).toBe(false);
        expect(token).not.toHaveBeenCalled();
      } finally {
        privacy.dispose();
      }
    },
  );

  it('restores only the owner and session id, even after an empty INITIAL_SESSION', async () => {
    const session = useSession(async () => owner);
    await session.whenReady();
    sdk.event('INITIAL_SESSION', null);
    expect(session.user.value?.id).toBe(owner);
    expect(useSessionStore().identity).toEqual({ owner, sessionId });
    expect(await session.getAccessToken()).toBeNull();
    expect(session.lapsed.value).toBe(false);
  });

  it('requires a fresh grant and checks the stored session again before revealing data', async () => {
    const session = useSession(async () => owner);
    const privacy = bindPrivacy(session, {
      get: async () => ({
        version: 1,
        owner,
        revision: 1,
        hidden: false,
        hideGeneration: 0,
        binding: testBinding(),
      }),
      update: vi.fn(),
    });
    try {
      await session.whenReady();
      await privacy.resume();
      expect(privacy.covered.value).toBe(true);
      expect(privacy.enabled.value).toBe(true);
      expect(await privacy.unlock(async () => true)).toBe(true);
      expect(privacy.covered.value).toBe(false);
      save(stored(other));
      await privacy.resume();
      expect(privacy.covered.value).toBe(true);
    } finally {
      privacy.dispose();
    }
  });

  it.each([
    null,
    {},
    { ...stored(), refresh_token: '' },
    { ...stored(), access_token: 'broken' },
    { ...stored(), expires_at: 5 },
    { ...stored(), user: { id: other } },
    { ...stored(), access_token: stored(other).access_token },
    stored(other),
  ])('refuses missing, damaged and foreign records, case %#', async (value) => {
    if (value) save(value);
    else localStorage.removeItem(key);
    const session = useSession(async () => owner);
    await session.whenReady();
    expect(session.user.value).toBeNull();
    expect(await session.getAccessToken()).toBeNull();
  });

  it('clears the device even if SDK sign-out cannot refresh first', async () => {
    const session = useSession(async () => owner);
    await session.whenReady();
    expect(session.user.value?.id).toBe(owner);
    await session.signOut();
    expect(session.user.value).toBeNull();
    expect(localStorage.getItem(key) === null).toBe(true);
    expect(session.lapsed.value).toBe(false);
  });

  it.each(['removed', 'switched'])('re-reads after cache hydration when %s', async (event) => {
    const seen: string[] = [];
    const session = useSession(async () => {
      if (event === 'removed') localStorage.removeItem(key);
      else save(stored(other));
      return owner;
    });
    watch(
      session.user,
      (u) => {
        if (u) seen.push(u.id);
      },
      { flush: 'sync' },
    );
    await session.whenReady();
    expect(localStorage.getItem(key) !== JSON.stringify(stored())).toBe(true);
    expect(seen).toEqual([]);
  });

  it.each(['removed', 'switched'])(
    'ignores a delayed sign-in after the device session was %s',
    async (event) => {
      const session = useSession(async () => owner);
      await session.whenReady();
      expect(session.user.value?.id).toBe(owner);
      if (event === 'removed') localStorage.removeItem(key);
      else save(stored(other));
      window.dispatchEvent(new StorageEvent('storage', { key }));
      expect(session.user.value).toBeNull();
      sdk.event('SIGNED_IN', stored(owner, Math.floor(Date.now() / 1000) + 3600));
      expect(session.user.value).toBeNull();
    },
  );

  it('a stale SDK read cannot undo a new sign-in during startup', async () => {
    const first = Promise.withResolvers<{ data: { session: unknown } }>();
    sdk.read.mockReturnValueOnce(first.promise);
    const session = useSession(async () => owner);
    const ready = session.whenReady();
    const next = stored(other, Math.floor(Date.now() / 1000) + 3600);
    save(next);
    sdk.event('SIGNED_IN', next);
    first.resolve({ data: { session: null } });
    await ready;
    expect(session.user.value?.id).toBe(other);
    expect(useSessionStore().localOnly).toBe(false);
  });

  it('retires local-only mode when the online event refreshes the same session', async () => {
    const session = useSession(async () => owner);
    await session.whenReady();
    const store = useSessionStore();
    expect(store.localOnly).toBe(true);
    const fresh = stored(owner, Math.floor(Date.now() / 1000) + 3600);
    save(fresh);
    vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(true);
    sdk.read.mockResolvedValueOnce({ data: { session: fresh } });
    window.dispatchEvent(new Event('online'));
    await vi.waitFor(() => expect(store.localOnly).toBe(false));
    expect(session.user.value?.id).toBe(owner);
  });

  it('keeps an open unprotected account when the local session read throws on wake', async () => {
    const session = useSession(async () => owner);
    await session.whenReady();
    const privacy = bindPrivacy(session, { get: async () => undefined, update: vi.fn() });
    try {
      await privacy.resume();
      expect(privacy.locked.value).toBe(false);
      vi.stubGlobal('localStorage', {
        getItem() {
          throw new DOMException('Denied', 'SecurityError');
        },
      });
      expect(useSessionStore().localIdentity()).toBeNull();
      await privacy.resume();
      expect(session.user.value?.id).toBe(owner);
      expect(privacy.locked.value).toBe(false);
    } finally {
      privacy.dispose();
    }
  });

  it.each([false, true])(
    'keeps the same owner but withdraws a PIN grant on a new session (PIN %s)',
    async (pin) => {
      const session = useSession(async () => owner);
      await session.whenReady();
      const privacy = bindPrivacy(session, {
        get: async () =>
          pin
            ? {
                version: 1,
                owner,
                revision: 1,
                hidden: false,
                hideGeneration: 0,
                binding: testBinding(),
              }
            : undefined,
        update: vi.fn(),
      });
      try {
        await privacy.resume();
        if (pin) expect(await privacy.unlock(async () => true)).toBe(true);
        expect(privacy.locked.value).toBe(false);
        const lost = vi.fn();
        watch(
          session.user,
          (user) => {
            if (!user) lost();
          },
          { flush: 'sync' },
        );
        const sid = crypto.randomUUID();
        const fresh = stored(owner, Math.floor(Date.now() / 1000) + 3600, sid);
        const read = Promise.withResolvers<{ data: { session: unknown } }>();
        sdk.read.mockReturnValueOnce(read.promise);
        save(fresh);
        window.dispatchEvent(new StorageEvent('storage', { key }));
        expect(lost).not.toHaveBeenCalled();
        expect(useSessionStore().identity).toEqual({ owner, sessionId: sid });
        expect(privacy.locked.value).toBe(pin);
        read.resolve({ data: { session: fresh } });
        await vi.waitFor(() => expect(useSessionStore().localOnly).toBe(false));
        expect(lost).not.toHaveBeenCalled();
        expect(privacy.locked.value).toBe(pin);
      } finally {
        privacy.dispose();
      }
    },
  );

  it('detects missed removal on the next token read', async () => {
    const session = useSession(async () => owner);
    await session.whenReady();
    expect(session.user.value?.id).toBe(owner);
    localStorage.removeItem(key);
    expect(await session.getAccessToken()).toBeNull();
    expect(session.user.value).toBeNull();
  });
});
