// @vitest-environment node
import { err, ok } from 'neverthrow';
import { createPinia, setActivePinia } from 'pinia';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { watch } from 'vue';
import { createDeviceLock } from '@/modules/device-lock';
import { createPinReset, type PinReset } from '@/modules/auth/application/pin-reset';
import { useSessionStore } from '@/modules/auth/infrastructure/session-store';
import type { supabase } from '@/modules/auth/infrastructure/supabase';
import { createPrivacy, recordOf, type Privacy, type PrivacyStorage } from '@/shared/privacy';

const owner = 'owner';
const code = '012345';

interface Tab {
  auth: ReturnType<typeof useSessionStore>;
  privacy: Privacy;
  provider: Record<'getUser' | 'signOut', ReturnType<typeof vi.fn>>;
  reset: PinReset;
  pin: ReturnType<typeof createDeviceLock>;
}

/** One browser profile: shared storage and channel, any number of tabs, one auth server. */
function device() {
  const rows = new Map<string, unknown>();
  const flags = { readOnly: false, reachable: true };
  const storage: PrivacyStorage = {
    get: async (key) => structuredClone(rows.get(key)),
    async update(key, change) {
      const next = structuredClone(change(structuredClone(rows.get(key))));
      if (flags.readOnly) throw new DOMException('disk full', 'QuotaExceededError');
      rows.set(key, next);
    },
  };
  const tabs: Tab[] = [];

  function tab(): Tab {
    const pinia = createPinia();
    setActivePinia(pinia);
    const auth = useSessionStore();
    const privacy: Privacy = createPrivacy(
      storage,
      (signal) => {
        for (const peer of tabs) if (peer.privacy !== privacy) peer.privacy.receive(signal);
      },
      async () => auth.identity,
    );
    watch(
      () => auth.identity,
      (identity) => void privacy.setSession(identity),
      { immediate: true, flush: 'sync' },
    );
    const provider = {
      getUser: vi.fn(async () => ({
        error: flags.reachable ? null : { name: 'AuthRetryableFetchError', status: 0 },
      })),
      signOut: vi.fn(async () => {
        for (const peer of tabs) peer.auth.follow(null, null);
        return { error: null };
      }),
    };
    const reset = createPinReset(privacy, storage, (() => ({
      auth: provider,
    })) as unknown as typeof supabase);
    const it = { auth, privacy, provider, reset, pin: createDeviceLock(privacy, storage) };
    tabs.push(it);
    return it;
  }
  /** The provider announces a session to every tab. It says nothing about how it was made. */
  async function session(sessionId: string, who = owner) {
    for (const peer of tabs) peer.auth.follow({ id: who }, sessionId);
    await settled();
  }
  const settled = () =>
    vi.waitFor(() => {
      for (const { auth, privacy } of tabs)
        if (auth.identity && privacy.covered.value && !privacy.locked.value) throw new Error();
    });
  return {
    tab,
    session,
    rows,
    flags,
    storage,
    row: (who = owner) => recordOf(who, rows.get(who)),
  };
}

/** A tab whose owner has enrolled a PIN and is looking at the gate. */
async function locked() {
  const d = device();
  const here = d.tab();
  await d.session('before');
  await vi.waitFor(() => expect(here.privacy.covered.value).toBe(false));
  expect(await here.pin.enroll(code, code)).toEqual(ok(undefined));
  expect(here.privacy.locked.value).toBe(true);
  return { ...d, here };
}

/** Press "Forgot PIN" and hand the intent's number to the sign-in page. */
async function forgot(tab: Tab) {
  expect(await tab.reset.start()).toEqual(ok(undefined));
  const id = tab.reset.takeId();
  expect(id).toEqual(expect.any(String));
  return id!;
}
const signedIn = (sessionId = 'after', who = owner) => ({ owner: who, sessionId });

beforeEach(() => vi.stubGlobal('navigator', { onLine: true }));
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it('records the intent without a token, ends the session as a lapse and leaves the lock alone', async () => {
  const { here, rows, row } = await locked();
  const before = structuredClone(row());
  const id = await forgot(here);

  expect(rows.get('pin-reset')).toEqual({
    id,
    owner,
    sessionId: 'before',
    revision: before.revision,
  });
  expect(here.auth.user).toBeNull();
  expect(here.auth.lapsed).toBe(true);
  // Only this device's session. Others of the same person stay signed in.
  expect(here.provider.signOut).toHaveBeenCalledExactlyOnceWith({ scope: 'local' });
  expect(row()).toEqual(before);
  // One sign-in page gets the number, a later lapse does not.
  expect(here.reset.takeId()).toBeUndefined();
});

it('removes PIN and passkey together after a new sign-in of the owner, once', async () => {
  const { here, rows, row, session } = await locked();
  const locks = row();
  rows.set(owner, {
    ...locks,
    hidden: true,
    hideGeneration: 4,
    binding: {
      ...locks.binding,
      passkey: {
        id: 'key',
        handle: 'h'.repeat(43),
        publicKey: 'p'.repeat(122),
        rpId: 'localhost',
        algorithm: -7,
      },
    },
  });
  const id = await forgot(here);
  await session('after');
  expect(here.privacy.locked.value).toBe(true);

  await here.reset.settle(id, signedIn());

  expect(here.reset.state.value).toBe('done');
  expect(row()).toMatchObject({ binding: null, hidden: true, hideGeneration: 4 });
  expect(row().revision).toBeGreaterThan(locks.revision);
  await vi.waitFor(() => expect(here.privacy.covered.value).toBe(false));
  expect(here.privacy.enabled.value).toBe(false);

  // A new lock is optional, and the spent intent cannot remove it.
  here.reset.dismiss();
  expect(here.reset.state.value).toBeNull();
  await here.pin.enroll('654321', '654321');
  await session('again');
  await here.reset.settle(id, signedIn('again'));
  expect(here.reset.state.value).toBe('rejected');
  expect(here.privacy.locked.value).toBe(true);
  expect(row().binding).not.toBeNull();
});

it('finishes in another tab and opens the one that asked', async () => {
  const { here, tab, session, row } = await locked();
  const id = await forgot(here);
  const other = tab();
  await session('after');
  await other.reset.settle(id, signedIn());
  expect(other.reset.state.value).toBe('done');
  expect(row().binding).toBeNull();
  await vi.waitFor(() => expect(here.privacy.covered.value).toBe(false));
});

it.each([
  ['the session that asked', signedIn('before')],
  ['a session the provider did not name', { owner, sessionId: null }],
  ['another account', signedIn('after', 'other')],
])('keeps the lock after %s', async (_name, session) => {
  const { here, row, rows } = await locked();
  const id = await forgot(here);
  await here.reset.settle(id, session);
  expect(row().binding).not.toBeNull();
  expect(here.reset.state.value).not.toBe('done');
  expect(rows.get('pin-reset')).toBeUndefined();
  // The refusal ends the attempt: the right session later is just a sign-in.
  await here.reset.settle(id, signedIn('later'));
  expect(row().binding).not.toBeNull();
});

it('never touches the other account’s own lock', async () => {
  const { here, row, rows, session } = await locked();
  const theirs = { ...structuredClone(row()), owner: 'other' };
  rows.set('other', theirs);
  const id = await forgot(here);
  await session('after', 'other');
  await here.reset.settle(id, signedIn('after', 'other'));
  expect(rows.get('other')).toEqual(theirs);
  expect(row().binding).not.toBeNull();
  expect(here.reset.state.value).toBeNull();
});

it('keeps the lock after a cancelled reset, an ordinary sign-in and a late link', async () => {
  const { here, row, rows, session } = await locked();
  const id = await forgot(here);
  expect(await here.reset.cancel(id)).toEqual(ok(undefined));
  expect(rows.get('pin-reset')).toBeUndefined();

  await session('ordinary');
  await here.reset.settle(null, signedIn('ordinary'));
  expect(here.reset.state.value).toBeNull();
  expect(here.privacy.locked.value).toBe(true);

  await session('late');
  await here.reset.settle(id, signedIn('late'));
  expect(here.reset.state.value).toBe('rejected');
  expect(row().binding).not.toBeNull();
  expect(here.privacy.locked.value).toBe(true);
});

it('an ordinary sign-in ends an abandoned reset, cancelling an old one does not end a new one', async () => {
  const { here, row, rows, session } = await locked();
  const first = await forgot(here);
  await session('ordinary');
  await here.reset.settle(null, signedIn('ordinary'));
  await vi.waitFor(() => expect(rows.get('pin-reset')).toBeUndefined());
  await here.reset.settle(first, signedIn('late'));
  expect(row().binding).not.toBeNull();

  await vi.waitFor(() => expect(here.privacy.enabled.value).toBe(true));
  const second = await forgot(here);
  await here.reset.cancel(first);
  await session('after');
  await here.reset.settle(second, signedIn());
  expect(row().binding).toBeNull();
});

it('the link of an earlier request does not finish a newer one', async () => {
  const { here, row, session } = await locked();
  const first = await forgot(here);
  await session('neighbour');
  await vi.waitFor(() => expect(here.privacy.enabled.value).toBe(true));
  await forgot(here);
  await session('late');
  await here.reset.settle(first, signedIn('late'));
  expect(here.reset.state.value).toBe('rejected');
  expect(row().binding).not.toBeNull();
});

it('a session that merely turns up does not remove the lock', async () => {
  const { here, tab, session, row, rows } = await locked();
  const neighbour = tab();
  await session('before');
  await forgot(here);
  // The old session comes back, its token refreshes, a stale tab repeats it, a new one arrives.
  for (const id of ['before', 'before', 'new', 'before']) {
    await session(id);
    await Promise.all([here.privacy.resume(), neighbour.privacy.resume()]);
    expect(here.privacy.locked.value).toBe(true);
    expect(neighbour.privacy.locked.value).toBe(true);
  }
  expect(row().binding).not.toBeNull();
  // Nothing spent the intent either: only a callback may.
  expect(rows.get('pin-reset')).toBeDefined();
});

it('a new lock set after the request is not removed by it', async () => {
  const { here, row, rows, session } = await locked();
  const id = await forgot(here);
  const { binding } = row();
  rows.set(owner, { ...row(), revision: row().revision + 1, binding });
  await session('after');
  await here.reset.settle(id, signedIn());
  expect(here.reset.state.value).toBe('rejected');
  expect(row().binding).toEqual(binding);
});

it('stays signed in and locked without a connection', async () => {
  const { here, flags, rows, row } = await locked();
  vi.stubGlobal('navigator', { onLine: false });
  expect(await here.reset.start()).toEqual(err('offline'));
  expect(rows.has('pin-reset')).toBe(false);

  // Wi-Fi that reports a connection and lets nothing through.
  vi.stubGlobal('navigator', { onLine: true });
  flags.reachable = false;
  expect(await here.reset.start()).toEqual(err('offline'));
  expect(here.provider.signOut).not.toHaveBeenCalled();
  expect(here.auth.identity).toMatchObject({ owner, sessionId: 'before' });
  expect(rows.get('pin-reset')).toBeUndefined();
  expect(here.reset.takeId()).toBeUndefined();
  expect(row().binding).not.toBeNull();
});

it.each([401, 403])('starts when the server has already ended the session (%i)', async (status) => {
  const { here } = await locked();
  here.provider.getUser.mockResolvedValueOnce({ error: { name: 'AuthApiError', status } });
  expect(await here.reset.start()).toEqual(ok(undefined));
  expect(here.auth.user).toBeNull();
});

it.each([429, 500])('keeps the session while the server cannot answer (%i)', async (status) => {
  const { here } = await locked();
  here.provider.getUser.mockResolvedValueOnce({ error: { name: 'AuthApiError', status } });
  expect(await here.reset.start()).toEqual(err('offline'));
  expect(here.auth.user).not.toBeNull();
});

it('a double tap starts one reset', async () => {
  const { here, rows } = await locked();
  const [a, b] = await Promise.all([here.reset.start(), here.reset.start()]);
  expect([a, b]).toEqual([ok(undefined), ok(undefined)]);
  expect(here.provider.signOut).toHaveBeenCalledOnce();
  expect(here.reset.takeId()).toBe((rows.get('pin-reset') as { id: string }).id);
});

it('cancelled while the server is slow, it does not end the session later', async () => {
  const { here, rows } = await locked();
  const answer = Promise.withResolvers<{ error: null }>();
  here.provider.getUser.mockReturnValueOnce(answer.promise);
  const first = here.reset.start();
  await vi.waitFor(() => expect(here.provider.getUser).toHaveBeenCalledOnce());
  await here.reset.cancel();
  answer.resolve({ error: null });
  expect(await first).toEqual(err('stale'));
  expect(here.provider.signOut).not.toHaveBeenCalled();
  expect(here.auth.identity).toMatchObject({ owner, sessionId: 'before' });
  expect(rows.get('pin-reset')).toBeUndefined();
});

it('cancelled while the request is being stored, it leaves nothing behind', async () => {
  const { here, rows, storage } = await locked();
  const read = storage.get;
  storage.get = async (key) => {
    storage.get = read;
    await here.reset.cancel();
    return read(key);
  };
  expect(await here.reset.start()).toEqual(err('stale'));
  expect(here.auth.user).not.toBeNull();
  expect(rows.get('pin-reset')).toBeUndefined();
  expect(here.reset.takeId()).toBeUndefined();
});

it('asked again after a cancel, it does not wait for the stalled attempt', async () => {
  const { here, rows } = await locked();
  const answer = Promise.withResolvers<{ error: null }>();
  here.provider.getUser.mockReturnValueOnce(answer.promise);
  const first = here.reset.start();
  await vi.waitFor(() => expect(here.provider.getUser).toHaveBeenCalledOnce());
  await here.reset.cancel();
  const id = await forgot(here);
  answer.resolve({ error: null });
  await first;
  // The late end of the first attempt does not take the second one's request with it.
  expect(rows.get('pin-reset')).toMatchObject({ id });
});

it('has nothing to reset without a lock', async () => {
  const d = device();
  const here = d.tab();
  await d.session('before');
  expect(await here.reset.start()).toEqual(err('stale'));
  expect(here.auth.user).not.toBeNull();
});

/** Damage a neighbour cannot have noticed yet: it still holds a grant and an old, high revision. */
async function damaged(raw: (row: Record<string, unknown>) => unknown, high = Date.now() - 1000) {
  const d = await locked();
  d.rows.set(owner, { ...d.row(), revision: high });
  const neighbour = d.tab();
  await d.session('before');
  await vi.waitFor(() => expect(neighbour.privacy.enabled.value).toBe(true));
  expect(await neighbour.pin.unlock(code)).toEqual(ok(undefined));
  expect(neighbour.privacy.covered.value).toBe(false);
  d.rows.set(owner, raw(d.rows.get(owner) as Record<string, unknown>));
  await d.here.privacy.resume();
  expect(d.here.privacy.failed.value).toBe(true);
  return { ...d, neighbour };
}

const damage = {
  'a broken verifier': (r: Record<string, unknown>) => ({ ...r, binding: { pin: 1 } }),
  'a lost revision': (r: Record<string, unknown>) => ({ ...r, revision: 'x' }),
  'a revision that cannot grow': (r: Record<string, unknown>) => ({
    ...r,
    revision: Number.MAX_SAFE_INTEGER,
    binding: 1,
  }),
  'a row that is not a record': () => 'garbage',
};

it.each(Object.entries(damage))('resets %s after a fresh sign-in', async (_name, raw) => {
  const { here, session, row, rows, neighbour } = await damaged(raw);
  expect(here.privacy.credentialTarget()).toBeUndefined();
  expect(await here.pin.enroll('654321', '654321')).toEqual(err('stale'));
  expect(await here.privacy.lockNow()).toBe(false);

  const broken = structuredClone(rows.get(owner));
  const id = await forgot(here);
  expect(rows.get(owner)).toEqual(broken);
  expect(rows.get('pin-reset')).toMatchObject({ revision: null });
  await session('after');
  expect(here.privacy.locked.value).toBe(true);
  await here.reset.settle(id, signedIn());

  expect(here.reset.state.value).toBe('done');
  expect(row().binding).toBeNull();
  await vi.waitFor(() => expect(here.privacy.covered.value).toBe(false));
  // The record is whole again: a new lock can be set and used.
  expect(await here.pin.enroll('654321', '654321')).toEqual(ok(undefined));
  expect(await here.pin.unlock('654321')).toEqual(ok(undefined));
  neighbour.privacy.background();
  await neighbour.privacy.resume();
  expect(neighbour.privacy.locked.value).toBe(true);
});

it.each([
  ['above the old high revision it knew', -1000],
  ['even after the clock was turned back', 3_600_000],
])('withdraws a neighbour’s grant at once, %s', async (_name, offset) => {
  const high = Date.now() + offset;
  const { here, neighbour, row } = await damaged((r) => ({ ...r, revision: 2, binding: 1 }), high);
  // A tab that missed the end of the session still shows the money on its old grant.
  here.provider.signOut.mockImplementationOnce(async () => {
    here.auth.follow(null, null);
    return { error: null };
  });
  const id = await forgot(here);
  expect(neighbour.privacy.covered.value).toBe(false);
  const closed: boolean[] = [];
  watch(neighbour.privacy.locked, (now) => closed.push(now), { flush: 'sync' });

  here.auth.follow({ id: owner }, 'after');
  await here.reset.settle(id, signedIn());

  expect(here.reset.state.value).toBe('done');
  expect(closed[0]).toBe(true);
  if (offset < 0) expect(row().revision).toBeGreaterThan(high);
  // With no way to order the two, the tab waits closed until it reads the device again.
  else await neighbour.privacy.resume();
  await vi.waitFor(() => expect(neighbour.privacy.enabled.value).toBe(false));
  await vi.waitFor(() => expect(neighbour.privacy.covered.value).toBe(false));
});

it('does not turn hidden amounts back on while repairing the record', async () => {
  const { here, session, row } = await damaged((r) => ({ ...r, hidden: 'x', hideGeneration: -1 }));
  const id = await forgot(here);
  await session('after');
  await here.reset.settle(id, signedIn());
  expect(row()).toMatchObject({ hidden: true, binding: null });
});

it('keeps the lock on a read-only disk and finishes once writing works again', async () => {
  const { here, flags, row, session } = await locked();
  flags.readOnly = true;
  // Before leaving: nothing happens, the person is still signed in at the gate.
  expect(await here.reset.start()).toEqual(err('unavailable'));
  expect(here.auth.user).not.toBeNull();
  expect(here.provider.signOut).not.toHaveBeenCalled();

  flags.readOnly = false;
  const id = await forgot(here);
  await session('after');
  flags.readOnly = true;
  await here.reset.settle(id, signedIn());
  expect(here.reset.state.value).toBe('unavailable');
  expect(row().binding).not.toBeNull();
  expect(here.privacy.locked.value).toBe(true);
  await here.reset.retry();
  expect(here.reset.state.value).toBe('unavailable');
  expect(here.privacy.locked.value).toBe(true);

  flags.readOnly = false;
  await here.reset.retry();
  expect(here.reset.state.value).toBe('done');
  expect(row().binding).toBeNull();
  await vi.waitFor(() => expect(here.privacy.covered.value).toBe(false));
});

it('a retry does not outlive the session that proved the owner', async () => {
  const { here, flags, row, session } = await locked();
  const id = await forgot(here);
  await session('after');
  flags.readOnly = true;
  await here.reset.settle(id, signedIn());
  flags.readOnly = false;
  await session('someone', 'other');
  expect(here.reset.state.value).toBeNull();
  await session('back');
  await here.reset.retry();
  expect(row().binding).not.toBeNull();
  expect(here.reset.state.value).toBeNull();
});

it('a sign-out during the write leaves the lock in place', async () => {
  const { here, row, session, storage } = await locked();
  const id = await forgot(here);
  await session('after');
  const read = storage.get;
  storage.get = async (key) => {
    const raw = await read(key);
    here.auth.follow({ id: 'other' }, 'theirs');
    return raw;
  };
  await here.reset.settle(id, signedIn());
  expect(row().binding).not.toBeNull();
  expect(here.reset.state.value).toBeNull();
});

/** Signed in again, but the device refused the write. It has room again by now. */
async function stuck() {
  const d = await locked();
  const id = await forgot(d.here);
  await d.session('after');
  d.flags.readOnly = true;
  await d.here.reset.settle(id, signedIn());
  expect(d.here.reset.state.value).toBe('unavailable');
  d.flags.readOnly = false;
  return d;
}
/** Both clocks of the device, moved apart when it slept or somebody set the time. */
function clocks(wall: number, monotonic = wall) {
  const [date, ticks] = [Date.now(), performance.now()];
  vi.spyOn(Date, 'now').mockReturnValue(date + wall);
  vi.spyOn(performance, 'now').mockReturnValue(ticks + monotonic);
}
const minutes = (n: number) => n * 60_000;

it.each([
  ['the PIN', (here: Tab) => here.pin.unlock(code)],
  ['a passkey', (here: Tab) => here.privacy.unlock(async () => true)],
])('a retry is worth nothing once %s has opened the screen', async (_name, open) => {
  const { here, row } = await stuck();
  await open(here);
  expect(here.privacy.covered.value).toBe(false);
  expect(here.reset.state.value).toBeNull();

  // At once, before any time limit, and after the idle lock has closed the screen.
  await here.reset.retry();
  expect(row().binding).not.toBeNull();
  clocks(minutes(30));
  await here.privacy.resume();
  expect(here.privacy.locked.value).toBe(true);
  await here.reset.retry();
  expect(row().binding).not.toBeNull();
  expect(here.privacy.locked.value).toBe(true);
});

it.each([
  ['five minutes later', minutes(5), minutes(5)],
  ['a day later', minutes(24 * 60), minutes(24 * 60)],
  ['after a sleep the monotonic clock did not count', minutes(6), 0],
  ['after the clock was turned back', -minutes(60), minutes(1)],
  ['after the clock was turned back by less than the time that passed', minutes(1), minutes(6)],
])('a retry removes nothing %s and leads to a new reset', async (_name, wall, monotonic) => {
  const { here, row, rows, session } = await stuck();
  here.privacy.background();
  clocks(wall, monotonic);
  await here.privacy.resume();
  await here.reset.retry();
  expect(here.reset.state.value).toBe('expired');
  expect(row().binding).not.toBeNull();
  expect(here.privacy.locked.value).toBe(true);
  expect(rows.get('pin-reset')).toBeUndefined();

  // Turning the clock again brings nothing back.
  vi.restoreAllMocks();
  await here.reset.retry();
  expect(row().binding).not.toBeNull();

  const id = await forgot(here);
  expect(here.reset.state.value).toBeNull();
  await session('again');
  await here.reset.settle(id, signedIn('again'));
  expect(here.reset.state.value).toBe('done');
  expect(row().binding).toBeNull();
});

it('a retry works within five minutes, also after a trip to free some space', async () => {
  const { here, row } = await stuck();
  here.privacy.background();
  clocks(minutes(5) - 1000);
  await here.privacy.resume();
  await here.reset.retry();
  expect(here.reset.state.value).toBe('done');
  expect(row().binding).toBeNull();
});

it('a failed retry does not prolong the sign-in', async () => {
  const { here, flags, row } = await stuck();
  flags.readOnly = true;
  clocks(minutes(4));
  await here.reset.retry();
  expect(here.reset.state.value).toBe('unavailable');
  flags.readOnly = false;
  clocks(minutes(2));
  await here.reset.retry();
  expect(here.reset.state.value).toBe('expired');
  expect(row().binding).not.toBeNull();
});

it.each(['reading the request', 'removing the lock'])(
  'a retry that waited past the limit while %s removes nothing',
  async (step) => {
    const { here, row, storage } = await stuck();
    const { get, update } = storage;
    if (step === 'reading the request')
      storage.get = async (key) => {
        const raw = await get(key);
        clocks(minutes(6));
        return raw;
      };
    else
      storage.update = async (key, change) => {
        if (key === owner) clocks(minutes(6));
        return update(key, change);
      };
    await here.reset.retry();
    expect(here.reset.state.value).toBe('expired');
    expect(row().binding).not.toBeNull();
  },
);

it.each(['expired', 'rejected'])('the old PIN ends the story of a reset that %s', async (end) => {
  const { here, rows } = await stuck();
  if (end === 'expired') clocks(minutes(6));
  else rows.set('pin-reset', undefined);
  await here.reset.retry();
  expect(here.reset.state.value).toBe(end);
  expect(await here.pin.unlock(code)).toEqual(ok(undefined));
  expect(here.reset.state.value).toBeNull();
});

/** The session as the SDK keeps it on the device. */
function savedSession(expiresAt: number, who = owner, sessionId = 'before') {
  const claims = { sub: who, session_id: sessionId, exp: expiresAt };
  const row = JSON.stringify({
    user: { id: who },
    refresh_token: 'fixture',
    expires_at: expiresAt,
    access_token: ['x', btoa(JSON.stringify(claims)), 'x'].join('.'),
  });
  vi.stubGlobal('localStorage', { getItem: () => row });
}
it.each([
  // The SDK repeats a failed refresh only a minute later and answers from memory until then.
  ['later', 'has run out', -60],
  ['offline', 'is still valid', 3600],
])('answers %s when the server is not reached and the token %s', async (answer, _name, left) => {
  const { here, flags, rows } = await locked();
  savedSession(Math.floor(Date.now() / 1000) + left);
  flags.reachable = false;
  expect(await here.reset.start()).toEqual(err(answer));
  expect(here.provider.signOut).not.toHaveBeenCalled();
  expect(here.auth.user).not.toBeNull();
  expect(rows.get('pin-reset')).toBeUndefined();
});

it('says that the session is already ending when a cancel comes too late', async () => {
  const { here, rows, row, session } = await locked();
  const answer = Promise.withResolvers<void>();
  here.provider.signOut.mockImplementationOnce(async () => {
    await answer.promise;
    here.auth.follow(null, null);
    return { error: null };
  });
  const first = here.reset.start();
  await vi.waitFor(() => expect(here.provider.signOut).toHaveBeenCalledOnce());
  expect(await here.reset.cancel()).toEqual(err('leaving'));
  answer.resolve();
  await first;
  expect(await here.reset.cancel()).toEqual(err('leaving'));
  // The reset itself is off: the way back is an ordinary sign-in.
  expect(here.reset.takeId()).toBeUndefined();
  expect(rows.get('pin-reset')).toBeUndefined();
  await session('after');
  await here.reset.settle(null, signedIn());
  expect(row().binding).not.toBeNull();
  expect(await here.reset.cancel()).toEqual(ok(undefined));
});

it('a cancel after a sign-out that did not work is an ordinary one', async () => {
  const { here } = await locked();
  here.provider.signOut.mockResolvedValueOnce({ error: { name: 'AuthError' } });
  expect(await here.reset.start()).toEqual(err('later'));
  expect(await here.reset.cancel()).toEqual(ok(undefined));
});

it('tells a store it cannot read from one it cannot write', async () => {
  const { here, flags, rows, row, session, storage } = await locked();
  const read = storage.get;
  const blocked = async () => {
    throw new DOMException('blocked', 'InvalidStateError');
  };
  storage.get = blocked;
  expect(await here.reset.start()).toEqual(err('unreadable'));
  expect(rows.has('pin-reset')).toBe(false);
  storage.get = read;
  flags.readOnly = true;
  expect(await here.reset.start()).toEqual(err('unavailable'));
  flags.readOnly = false;

  const id = await forgot(here);
  await session('after');
  storage.get = blocked;
  await here.reset.settle(id, signedIn());
  expect(here.reset.state.value).toBe('unreadable');
  expect(row().binding).not.toBeNull();
  storage.get = read;
  await here.reset.retry();
  expect(here.reset.state.value).toBe('done');
});

/** How the eye stands and what the setting says, in one tab. */
const mask = ({ privacy }: Tab) => ({
  eye: privacy.hidden.value,
  setting: privacy.saved.value,
  onlyHere: privacy.tabOnly.value,
});
it.each([
  ['a lost setting', (r: Record<string, unknown>) => ({ ...r, hidden: 'x' }), true],
  ['a row that is not a record', () => 'garbage', true],
  [
    'an old hidden row with a broken verifier',
    (r: Record<string, unknown>) => ({ ...r, hidden: true, hideGeneration: 1, binding: 1 }),
    true,
  ],
  ['a broken verifier', (r: Record<string, unknown>) => ({ ...r, binding: { pin: 1 } }), false],
  [
    'a broken verifier with nothing ever hidden',
    (r: Record<string, unknown>) => ({ ...r, hideGeneration: 0, binding: { pin: 1 } }),
    false,
  ],
])('after a reset of %s the eye and the setting agree in every tab', async (_name, raw, hidden) => {
  for (const missed of [false, true]) {
    let shown: unknown;
    const d = await locked();
    const neighbour = d.tab();
    await d.session('before');
    await vi.waitFor(() => expect(neighbour.privacy.enabled.value).toBe(true));
    expect(await neighbour.pin.unlock(code)).toEqual(ok(undefined));
    // Hidden and shown again, so this tab has already heard of a few hides.
    for (const value of [true, true, false])
      expect(await neighbour.privacy.saveMask(value)).toBe(true);
    expect(neighbour.privacy.masked.value).toBe(false);
    d.rows.set(owner, raw(d.rows.get(owner) as Record<string, unknown>));
    await d.here.privacy.resume();
    // One neighbour hears the session end, the other slept through it with its grant.
    if (missed)
      d.here.provider.signOut.mockImplementationOnce(async () => {
        d.here.auth.follow(null, null);
        return { error: null };
      });
    const id = await forgot(d.here);
    if (missed) d.here.auth.follow({ id: owner }, 'after');
    else await d.session('after');
    await d.here.reset.settle(id, signedIn());
    expect(d.here.reset.state.value).toBe('done');
    await neighbour.privacy.resume();
    for (const tab of [d.here, neighbour]) {
      await vi.waitFor(() => expect(tab.privacy.covered.value).toBe(false));
      shown = { missed, ...mask(tab), masked: tab.privacy.masked.value };
      expect(shown).toEqual({
        missed,
        eye: hidden,
        setting: hidden,
        onlyHere: false,
        masked: hidden,
      });
    }
    expect(d.row().hidden).toBe(hidden);
  }
});

it.each([
  ['a lost count', 'x'],
  ['a count that cannot grow', Number.MAX_SAFE_INTEGER],
])(
  'a tab that slept through the reset of %s and the next hide keeps amounts hidden',
  async (_name, count) => {
    const d = await locked();
    const sleeper = d.tab();
    await d.session('before');
    await vi.waitFor(() => expect(sleeper.privacy.enabled.value).toBe(true));
    expect(await sleeper.pin.unlock(code)).toEqual(ok(undefined));
    for (const value of [true, false]) expect(await sleeper.privacy.saveMask(value)).toBe(true);
    d.rows.set(owner, { ...d.row(), hideGeneration: count, binding: { pin: 1 } });
    await d.here.privacy.resume();
    // Neither the end of the session nor any message reaches it.
    d.here.provider.signOut.mockImplementationOnce(async () => {
      d.here.auth.follow(null, null);
      return { error: null };
    });
    const deaf = vi.spyOn(sleeper.privacy, 'receive').mockImplementation(() => undefined);
    const id = await forgot(d.here);
    d.here.auth.follow({ id: owner }, 'after');
    await d.here.reset.settle(id, signedIn());
    expect(d.here.reset.state.value).toBe('done');
    await vi.waitFor(() => expect(d.here.privacy.covered.value).toBe(false));
    // Nobody can tell what the sleeper has seen, so the repair itself hides.
    expect(d.row().hidden).toBe(true);
    expect(await d.here.privacy.saveMask(false)).toBe(true);
    expect(await d.here.privacy.saveMask(true)).toBe(true);
    deaf.mockRestore();

    sleeper.privacy.background();
    await sleeper.privacy.resume();
    await vi.waitFor(() => expect(sleeper.privacy.covered.value).toBe(false));
    expect(mask(sleeper)).toEqual({ eye: true, setting: true, onlyHere: false });
    expect(sleeper.privacy.masked.value).toBe(true);
  },
);

it('a tab that missed a change of person does not end the session of the next one', async () => {
  const { here, row, rows } = await locked();
  savedSession(Math.floor(Date.now() / 1000) + 3600, 'other', 'theirs');
  expect(await here.reset.start()).toEqual(err('stale'));
  expect(here.provider.signOut).not.toHaveBeenCalled();
  expect(here.auth.identity).toEqual({ owner: 'other', sessionId: 'theirs' });
  expect(rows.get('pin-reset')).toBeUndefined();
  expect(row().binding).not.toBeNull();
});
