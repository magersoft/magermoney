import { describe, expect, it, vi } from 'vitest';
import { createPrivacy, type PrivacySignal, type PrivacyStorage } from '@/shared/privacy';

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
    const read = vi.fn(async () => alice);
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
