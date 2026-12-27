import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  createPrivacy,
  type PrivacySession,
  type PrivacySignal,
  type PrivacyStorage,
} from '@/shared/privacy';

const alice = { owner: 'alice', sessionId: 'first' };
const bob = { owner: 'bob', sessionId: 'second' };

function device() {
  const rows = new Map<string, unknown>();
  const storage: PrivacyStorage = {
    get: vi.fn(async (key: string) => rows.get(key)),
    async update(key, change) {
      rows.set(key, change(rows.get(key)));
    },
  };
  const listeners = new Set<(signal: PrivacySignal) => void>();
  function tab() {
    const read = vi.fn(async (): Promise<PrivacySession | null> => alice);
    const send = vi.fn((signal: PrivacySignal) => {
      for (const listener of listeners) if (listener !== state.receive) listener(signal);
    });
    const state = createPrivacy(storage, send, read);
    listeners.add(state.receive);
    return { ...state, read, send, freeze: () => listeners.delete(state.receive) };
  }
  return { tab, rows, storage };
}

describe('amounts in separate tabs', () => {
  it('starts covered and masked until the owner’s preference is known', async () => {
    const { tab } = device();
    const a = tab();
    expect(a.covered.value).toBe(true);
    expect(a.masked.value).toBe(true);
    const restoring = a.setSession(alice);
    expect(a.masked.value).toBe(true);
    await restoring;
    expect(a.covered.value).toBe(false);
    expect(a.masked.value).toBe(false);
    await a.saveMask(true);
    const fresh = tab();
    await fresh.setSession(alice);
    expect(fresh.masked.value).toBe(true);
    await fresh.setSession(bob);
    expect(fresh.masked.value).toBe(false);
  });

  it('hides immediately, reveals only here, and gives new tabs the last saved choice', async () => {
    const { tab } = device();
    const a = tab(),
      peer = tab(),
      other = tab();
    await Promise.all([a.setSession(alice), peer.setSession(alice), other.setSession(bob)]);
    const saving = a.saveMask(true);
    expect(a.masked.value).toBe(true);
    expect(peer.masked.value).toBe(true);
    expect(other.masked.value).toBe(false);
    await saving;
    peer.revealHere();
    expect(peer.masked.value).toBe(false);
    const fresh = tab();
    await fresh.setSession(alice);
    expect(fresh.masked.value).toBe(true);
    await a.saveMask(true);
    expect(peer.masked.value).toBe(true);
    await a.saveMask(false);
    expect(a.masked.value).toBe(false);
    await peer.resume();
    expect(peer.masked.value).toBe(true);
    const newest = tab();
    await newest.setSession(alice);
    expect(newest.masked.value).toBe(false);
  });

  it('reconciles a missed hide even if the preference is back to visible by wake', async () => {
    const { tab } = device();
    const a = tab(),
      sleeping = tab();
    await a.setSession(alice);
    await sleeping.setSession(alice);
    sleeping.freeze();
    await a.saveMask(true);
    await a.saveMask(false);
    expect(sleeping.masked.value).toBe(false);
    const waking = sleeping.resume();
    expect(sleeping.covered.value).toBe(true);
    await waking;
    expect(sleeping.covered.value).toBe(false);
    expect(sleeping.masked.value).toBe(true);
  });
});

const enrolled = {
  owner: alice.owner,
  version: 1,
  hidden: true,
  hideGeneration: 1,
  binding: { method: 'test' },
  revision: 1,
};
const valid = async () => true;
const trusted = { type: 'keydown', isTrusted: true };

async function lockedDevice() {
  const d = device();
  d.rows.set(alice.owner, enrolled);
  const a = d.tab();
  await a.setSession(alice);
  expect(a.locked.value).toBe(true);
  expect(await a.unlock(valid)).toBe(true);
  expect(a.covered.value).toBe(false);
  return { ...d, a };
}

describe('a tab’s grant', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('resets the five-minute deadline only for trusted input in a visible tab', async () => {
    const { a } = await lockedDevice();
    vi.advanceTimersByTime(299_999);
    a.interact(trusted);
    vi.advanceTimersByTime(299_998);
    a.interact({ ...trusted, isTrusted: false });
    a.interact({ type: 'online', isTrusted: true });
    await a.setSession({ ...alice });
    vi.advanceTimersByTime(1);
    expect(a.covered.value).toBe(false);
    vi.advanceTimersByTime(1);
    expect(a.locked.value).toBe(true);
  });

  it('covers immediately and counts one continuous minute even with repeated background events', async () => {
    const { a } = await lockedDevice();
    a.background();
    expect(a.covered.value).toBe(true);
    vi.advanceTimersByTime(59_999);
    await a.resume();
    expect(a.covered.value).toBe(false);
    a.background();
    vi.advanceTimersByTime(59_999);
    a.background();
    a.interact(trusted);
    expect(a.locked.value).toBe(false);
    vi.advanceTimersByTime(1);
    expect(a.locked.value).toBe(true);
    await a.resume();
    expect(a.covered.value).toBe(true);
  });

  it('uses the earlier deadline and checks elapsed time before input or wake can extend it', async () => {
    const { a } = await lockedDevice();
    vi.advanceTimersByTime(290_000);
    a.background();
    vi.setSystemTime(Date.now() + 10_000);
    await a.resume();
    expect(a.locked.value).toBe(true);
    await a.unlock(valid);
    vi.setSystemTime(Date.now() + 300_000);
    a.interact(trusted);
    expect(a.locked.value).toBe(true);
    await a.unlock(valid);
    a.background();
    vi.setSystemTime(Date.now() + 60_000);
    await a.resume();
    expect(a.locked.value).toBe(true);
  });

  it('commits revocation before telling peers, drops temporary reveals and catches missed locks', async () => {
    const { a, rows, tab } = await lockedDevice();
    const peer = tab(),
      asleep = tab();
    for (const t of [peer, asleep]) {
      await t.setSession(alice);
      await t.unlock(valid);
      t.revealHere();
      expect(t.masked.value).toBe(false);
    }
    asleep.freeze();
    const pending = a.lockNow();
    expect(a.locked.value).toBe(true);
    expect(a.send).not.toHaveBeenCalled();
    await pending;
    expect(rows.get(alice.owner)).toEqual({ ...enrolled, revision: 2 });
    expect(a.send).toHaveBeenCalledWith({ owner: alice.owner, kind: 'lock', revision: 2 });
    expect(peer.locked.value).toBe(true);
    expect(asleep.locked.value).toBe(false);
    await asleep.resume();
    expect(asleep.locked.value).toBe(true);
    expect(await asleep.unlock(valid)).toBe(true);
    expect(asleep.masked.value).toBe(true);
    expect(peer.locked.value).toBe(true);
  });

  it('keeps both increments for simultaneous locks and rejects late or cancelled verification', async () => {
    const { a, tab, rows } = await lockedDevice();
    const peer = tab();
    await peer.setSession(alice);
    await peer.unlock(valid);
    await Promise.all([a.lockNow(), peer.lockNow()]);
    expect(rows.get(alice.owner)).toEqual({ ...enrolled, revision: 3 });
    const slow = Promise.withResolvers<boolean>();
    const pending = a.unlock(() => slow.promise);
    a.cancel();
    slow.resolve(true);
    expect(await pending).toBe(false);
    expect(a.locked.value).toBe(true);
    const later = Promise.withResolvers<boolean>();
    const result = a.unlock(() => later.promise);
    a.freeze();
    await peer.lockNow();
    later.resolve(true);
    expect(await result).toBe(false);
    expect(a.locked.value).toBe(true);
  });

  it('never restores an unlock from the device and invalidates on a changed or unprovable session', async () => {
    const { a, tab, rows } = await lockedDevice();
    const reload = tab();
    await reload.setSession(alice);
    expect(reload.locked.value).toBe(true);
    expect(rows.get(alice.owner)).toEqual(enrolled);
    await a.resume();
    expect(a.locked.value).toBe(false);
    a.read.mockResolvedValue({ ...alice, sessionId: 'replacement' });
    await a.resume();
    expect(a.locked.value).toBe(true);
    expect(await a.unlock(valid)).toBe(true);
    a.read.mockResolvedValue({ ...alice, sessionId: null });
    await a.resume();
    expect(a.locked.value).toBe(true);
  });
});
