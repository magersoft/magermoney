import { testBinding } from './fixtures/privacy';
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

describe('without a PIN only a choice to hide hides', () => {
  describe('amounts shown after a hide that is still being written', () => {
    /** Two open tabs, a write that waits to be let go, and signals that can be lost. */
    async function hiding() {
      const { tab, rows, storage } = device();
      const [a, b, peer] = [tab(), tab(), tab()];
      await Promise.all([a, b, peer].map((one) => one.setSession(alice)));
      const write = storage.update;
      function hide(from: typeof a) {
        let go!: () => void;
        const gate = new Promise<void>((resolve) => (go = resolve));
        storage.update = async (owner, change) => {
          await gate;
          await write(owner, change);
        };
        const saving = from.saveMask(true);
        storage.update = write;
        return () => (go(), saving);
      }
      return { a, b, peer, rows, commit: hide(a), fresh: tab };
    }

    it('stay shown when the device has kept it', async () => {
      const { peer, commit, fresh } = await hiding();
      expect(peer.masked.value).toBe(true);
      peer.revealHere();
      await commit();
      expect(peer.masked.value).toBe(false);
      expect(peer.saved.value).toBe(true);
      await peer.resume();
      expect(peer.masked.value).toBe(false);
      const next = fresh();
      await next.setSession(alice);
      expect(next.masked.value).toBe(true);
    });

    it('stay shown when the choice to show was saved meanwhile', async () => {
      const { peer, commit } = await hiding();
      expect(await peer.saveMask(false)).toBe(true);
      await commit();
      expect(peer.masked.value).toBe(false);
    });

    it('stay shown when the tab reads the device before it is told', async () => {
      const { peer, commit } = await hiding();
      peer.revealHere();
      peer.freeze();
      await commit();
      await peer.resume();
      expect(peer.masked.value).toBe(false);
    });

    it('stay shown in the tab that was hiding', async () => {
      const { a, commit } = await hiding();
      a.revealHere();
      expect(await commit()).toBe(true);
      expect(a.masked.value).toBe(false);
      expect(a.saved.value).toBe(true);
      await a.resume();
      expect(a.masked.value).toBe(false);
    });

    it('are hidden by a later hide, told of or only read', async () => {
      const { a, b, peer, commit } = await hiding();
      peer.revealHere();
      await commit();
      await b.saveMask(true);
      expect(peer.masked.value).toBe(true);
      peer.revealHere();
      peer.freeze();
      await a.saveMask(true);
      expect(peer.masked.value).toBe(false);
      await peer.resume();
      expect(peer.masked.value).toBe(true);
    });

    it('are hidden by the second signal when the first was lost', async () => {
      const { a, peer, commit } = await hiding();
      await commit();
      peer.revealHere();
      a.send.mockImplementationOnce(() => {});
      await a.saveMask(true);
      expect(a.send).toHaveBeenCalledTimes(4);
      expect(peer.masked.value).toBe(true);
    });

    it('are hidden when another hide went unheard before this one was kept', async () => {
      const { b, peer, rows, commit } = await hiding();
      peer.revealHere();
      b.send.mockImplementation(() => {});
      await b.saveMask(true);
      await commit();
      expect(rows.get(alice.owner)).toMatchObject({ hideGeneration: 2 });
      expect(peer.masked.value).toBe(true);
    });

    it('are hidden in the tab that was hiding when it had not heard of another hide', async () => {
      const { a, b, commit } = await hiding();
      a.revealHere();
      b.send.mockImplementation(() => {});
      await b.saveMask(true);
      await commit();
      expect(a.masked.value).toBe(true);
    });

    it('hides where the browser gives no random names, as on a plain address', async () => {
      const { tab } = device();
      const a = tab();
      await a.setSession(alice);
      vi.stubGlobal('crypto', {});
      await a.saveMask(true);
      vi.unstubAllGlobals();
      expect(a.masked.value).toBe(true);
    });

    it('are hidden by a tab of an older release, which leaves the name of the hide before', async () => {
      const { peer, rows, commit } = await hiding();
      peer.freeze();
      await commit();
      expect(await peer.saveMask(false)).toBe(true);
      const row = rows.get(alice.owner) as { hideGeneration: number };
      rows.set(alice.owner, { ...row, hidden: true, hideGeneration: row.hideGeneration + 1 });
      await peer.resume();
      expect(peer.masked.value).toBe(true);
    });
  });

  describe('the last choice also rules the next start, in whatever order the device keeps them', () => {
    /** Tabs whose writes wait to be let go one by one, and a start that shows what was kept. */
    async function slow(count = 2, hidden = true) {
      const { tab, rows, storage } = device();
      const tabs = Array.from({ length: count }, tab);
      await Promise.all(tabs.map((one) => one.setSession(alice)));
      if (hidden) await tabs[0]!.saveMask(true);
      const write = storage.update;
      function press(from: (typeof tabs)[number], value: boolean) {
        const gate = Promise.withResolvers<void>();
        storage.update = async (owner, change) => {
          await gate.promise;
          await write(owner, change);
        };
        const done = from.saveMask(value);
        storage.update = write;
        return () => (gate.resolve(), done);
      }
      async function start() {
        const next = tab();
        await next.setSession(alice);
        return next.masked.value;
      }
      return { tabs, rows, press, start };
    }

    it('hidden after a show that is still being written', async () => {
      const { tabs, press, start } = await slow();
      const [a, b] = tabs as [(typeof tabs)[number], (typeof tabs)[number]];
      const show = press(b, false);
      await a.saveMask(true);
      expect(await show()).toBe(false);
      expect([a.masked.value, b.masked.value]).toEqual([true, true]);
      expect(await start()).toBe(true);
      expect(b.failed.value).toBe(false);
    });

    it('hidden after a show, when the word of it did not come before the write', async () => {
      const { tabs, press, start } = await slow();
      const [a, b] = tabs as [(typeof tabs)[number], (typeof tabs)[number]];
      const show = press(b, false);
      b.freeze();
      await a.saveMask(true);
      expect(await show()).toBe(false);
      expect(b.masked.value).toBe(true);
      expect(await start()).toBe(true);
      // The tab knows of that hide now, so the next press is the last one.
      expect(await b.saveMask(false)).toBe(true);
      expect(await start()).toBe(false);
    });

    it('hidden in the tab too, where amounts were shown for a while before', async () => {
      const { tabs, press, start } = await slow();
      const [a, b] = tabs as [(typeof tabs)[number], (typeof tabs)[number]];
      b.revealHere();
      const show = press(b, false);
      b.freeze();
      await a.saveMask(true);
      expect(await show()).toBe(false);
      expect(b.masked.value).toBe(true);
      expect(await start()).toBe(true);
    });

    it('shown after a hide that is written later', async () => {
      const { tabs, press, start } = await slow(4, false);
      const [a, b, other, unaware] = tabs as [
        (typeof tabs)[number],
        (typeof tabs)[number],
        (typeof tabs)[number],
        (typeof tabs)[number],
      ];
      unaware.freeze();
      const hide = press(a, true);
      expect(await b.saveMask(false)).toBe(true);
      // A show from a tab that knew nothing of that hide does not forget the answer.
      expect(await unaware.saveMask(false)).toBe(true);
      expect(await hide()).toBe(true);
      expect(b.masked.value).toBe(false);
      expect(b.saved.value).toBe(false);
      expect([a.masked.value, other.masked.value]).toEqual([true, true]);
      expect(await start()).toBe(false);
    });

    it('hidden when a hide after that show is written before the older one', async () => {
      const { tabs, press, start } = await slow(3, false);
      const [a, b, c] = tabs as [
        (typeof tabs)[number],
        (typeof tabs)[number],
        (typeof tabs)[number],
      ];
      const older = press(a, true);
      await b.saveMask(false);
      await c.saveMask(true);
      await older();
      expect(await start()).toBe(true);
    });

    it('shown after hides of the same tab, however fast the eye was pressed', async () => {
      const { tabs, press, start } = await slow(1, false);
      const a = tabs[0]!;
      const writes = [press(a, true), press(a, false), press(a, true), press(a, false)];
      const done = [];
      for (const write of writes) done.push(await write());
      expect(done.at(-1)).toBe(true);
      expect(a.masked.value).toBe(false);
      expect(await start()).toBe(false);
    });

    it('hidden when the hide before the show was kept after one the tab never heard of', async () => {
      const { tabs, press, start } = await slow(2, false);
      const [a, b] = tabs as [(typeof tabs)[number], (typeof tabs)[number]];
      const hide = press(a, true);
      const show = press(a, false);
      a.freeze();
      await b.saveMask(true);
      await hide();
      expect(await show()).toBe(false);
      expect(await start()).toBe(true);
    });

    it('hidden when a hide the tab never heard of was kept before the one it answered', async () => {
      const { tabs, press, start } = await slow(3, false);
      const [a, b, c] = tabs as [
        (typeof tabs)[number],
        (typeof tabs)[number],
        (typeof tabs)[number],
      ];
      const heard = press(a, true);
      const show = press(b, false);
      b.freeze();
      await c.saveMask(true);
      await heard();
      expect(await show()).toBe(false);
      expect(b.masked.value).toBe(true);
      expect(await start()).toBe(true);
    });

    it('hidden when the hide was heard of only after the show was pressed', async () => {
      const { tabs, press, start } = await slow();
      const [a, b] = tabs as [(typeof tabs)[number], (typeof tabs)[number]];
      const show = press(b, false);
      const hide = press(a, true);
      await show();
      await hide();
      expect(await start()).toBe(true);
    });

    it('shown when the hide before it was kept by the time of the write', async () => {
      const { tabs, press, start } = await slow(2, false);
      const [a, b] = tabs as [(typeof tabs)[number], (typeof tabs)[number]];
      const hide = press(a, true);
      const show = press(b, false);
      b.freeze();
      await hide();
      expect(await show()).toBe(true);
      expect(b.masked.value).toBe(false);
      expect(await start()).toBe(false);
    });
  });

  describe('the names of hides', () => {
    it('are forgotten with the account: back in it, a hide kept meanwhile still hides', async () => {
      const { tab, storage } = device();
      const [a, b] = [tab(), tab()];
      await Promise.all([a.setSession(alice), b.setSession(alice)]);
      const write = storage.update;
      const gate = Promise.withResolvers<void>();
      storage.update = async (owner, change) => {
        await gate.promise;
        await write(owner, change);
      };
      const saving = a.saveMask(true);
      storage.update = write;
      expect(b.masked.value).toBe(true);
      await b.setSession(bob);
      await b.setSession(alice);
      expect(b.masked.value).toBe(false);
      gate.resolve();
      await saving;
      expect(b.masked.value).toBe(true);
    });

    it('differ between tabs: a new hide is not taken for one heard of before', async () => {
      const { tab, storage } = device();
      const [a, b, c] = [tab(), tab(), tab()];
      await Promise.all([a, b, c].map((one) => one.setSession(alice)));
      // Heard of and never kept: the name stays with the tab that heard it.
      const write = storage.update;
      storage.update = () => Promise.reject(new Error('quota'));
      await a.saveMask(true);
      storage.update = write;
      b.revealHere();
      // The first word of the other hide is lost, only the kept one arrives.
      c.send.mockImplementationOnce(() => {});
      await c.saveMask(true);
      expect(b.masked.value).toBe(true);
    });
  });

  it('leaves a tab where nothing was hidden alone, away, back and with no answer about the session', async () => {
    const { tab, storage } = device();
    const a = tab();
    expect(a.hidden.value).toBe(true);
    await a.setSession(alice);
    const shown = () => expect([a.masked.value, a.hidden.value]).toEqual([false, false]);
    shown();
    a.background();
    shown();
    a.read.mockReturnValueOnce(new Promise(() => {}));
    void a.resume();
    shown();
    for (const failure of [new Error('offline'), null]) {
      if (failure) a.read.mockRejectedValueOnce(failure);
      else a.read.mockResolvedValueOnce(null);
      a.background();
      await a.resume();
      shown();
    }
    vi.mocked(storage.get).mockRejectedValueOnce(new Error('blocked'));
    a.background();
    await a.resume();
    shown();
    await a.resume();
    expect(a.failed.value).toBe(false);
    shown();
    await a.setSession({ ...alice, sessionId: 'signed in again' });
    shown();
  });

  it('keeps a reveal through a failed check, and covers it only while the tab is away or unread', async () => {
    const { tab } = device();
    const a = tab();
    await a.setSession(alice);
    await a.saveMask(true);
    a.revealHere();
    a.read.mockRejectedValueOnce(new Error('offline'));
    await a.resume();
    expect(a.masked.value).toBe(false);
    a.background();
    expect([a.masked.value, a.hidden.value]).toEqual([true, false]);
    a.read.mockRejectedValueOnce(new Error('offline'));
    await a.resume();
    expect(a.masked.value).toBe(true);
    await a.resume();
    expect(a.masked.value).toBe(false);
    await a.setSession(bob);
    await a.setSession(alice);
    expect(a.masked.value).toBe(true);
  });

  it('takes both choices while the session is still being checked', async () => {
    const { tab, rows } = device();
    const a = tab();
    await a.setSession(alice);
    a.read.mockReturnValue(new Promise(() => {}));
    void a.resume();
    const hiding = a.saveMask(true);
    expect(a.masked.value).toBe(true);
    expect(await hiding).toBe(true);
    expect(rows.get(alice.owner)).toMatchObject({ hidden: true, hideGeneration: 1 });
    expect(await a.saveMask(false)).toBe(true);
    expect(a.masked.value).toBe(false);
  });

  it('finds a missed hide on waking without an answer about the session', async () => {
    const { tab } = device();
    const a = tab(),
      sleeping = tab();
    await Promise.all([a.setSession(alice), sleeping.setSession(alice)]);
    sleeping.freeze();
    await a.saveMask(true);
    sleeping.read.mockReturnValue(new Promise(() => {}));
    void sleeping.resume();
    await vi.waitFor(() => expect(sleeping.masked.value).toBe(true));
  });

  it('closes at once when another account is here on waking, and shows it nothing of the old one', async () => {
    const { tab } = device();
    const a = tab();
    await a.setSession(alice);
    expect(a.masked.value).toBe(false);
    a.read.mockResolvedValueOnce(bob);
    a.background();
    await a.resume();
    expect([a.masked.value, a.locked.value, a.failed.value]).toEqual([true, true, true]);
    await a.setSession(bob);
    expect([a.masked.value, a.locked.value]).toEqual([false, false]);
  });

  it('does not let an older read undo what was saved meanwhile', async () => {
    const { tab, storage } = device();
    const a = tab();
    await a.setSession(alice);
    await a.saveMask(true);
    const old = Promise.withResolvers<unknown>();
    const now = vi.mocked(storage.get).getMockImplementation()!;
    vi.mocked(storage.get).mockReturnValue(old.promise);
    const before = vi.mocked(storage.get).mock.calls.length;
    const waking = a.resume();
    await vi.waitFor(() => expect(storage.get).toHaveBeenCalledTimes(before + 2));
    await a.saveMask(false);
    vi.mocked(storage.get).mockImplementation(now);
    old.resolve({ ...enrolled, binding: null, revision: 0 });
    await waking;
    expect([a.masked.value, a.saved.value]).toEqual([false, false]);
  });

  it('knows what this device keeps apart from what this tab shows', async () => {
    const { tab, storage } = device();
    const a = tab();
    expect(a.saved.value).toBeUndefined();
    await a.setSession(alice);
    expect(a.saved.value).toBe(false);
    await a.saveMask(true);
    a.revealHere();
    expect([a.masked.value, a.saved.value]).toEqual([false, true]);
    await a.saveMask(false);
    vi.spyOn(storage, 'update').mockRejectedValueOnce(new Error('full'));
    expect(await a.saveMask(true)).toBe(false);
    expect([a.masked.value, a.saved.value]).toEqual([true, false]);
  });
});

describe('a tab that comes back with a PIN', () => {
  it('masks while away and until it is read again, and a visible window not at all', async () => {
    const { a } = await lockedDevice();
    await a.saveMask(false);
    expect(a.masked.value).toBe(false);
    const checking = a.resume();
    expect([a.covered.value, a.masked.value]).toEqual([true, false]);
    await checking;
    a.background();
    expect([a.masked.value, a.hidden.value]).toEqual([true, false]);
    const waking = a.resume();
    expect(a.masked.value).toBe(true);
    await waking;
    expect(a.masked.value).toBe(false);
    a.read.mockResolvedValueOnce(bob);
    await a.resume();
    expect(a.masked.value).toBe(true);
  });

  it.each([
    ['set', false],
    ['changed', true],
  ])('closes for a PIN %s in another tab without waiting for the session', async (_, bound) => {
    const { tab, rows } = device();
    const before = { ...enrolled, hidden: false, hideGeneration: 0 };
    if (bound) rows.set(alice.owner, before);
    const a = tab();
    await a.setSession(alice);
    if (bound) await a.unlock(valid);
    expect([a.locked.value, a.masked.value]).toEqual([false, false]);
    const binding = testBinding();
    binding.pin.digest.fill(1);
    rows.set(alice.owner, { ...before, revision: 2, binding });
    a.read.mockReturnValue(new Promise(() => {}));
    void a.resume();
    await vi.waitFor(() => expect([a.locked.value, a.masked.value]).toEqual([true, true]));
    a.revealHere();
    expect(a.masked.value).toBe(true);
  });

  it('does not open for a PIN removed in another tab until the session answers', async () => {
    const { a, rows } = await lockedDevice();
    rows.set(alice.owner, { ...enrolled, revision: 2, binding: null });
    const session = Promise.withResolvers<PrivacySession | null>();
    a.read.mockReturnValueOnce(session.promise);
    const waking = a.resume();
    await vi.waitFor(() => expect(a.locked.value).toBe(true));
    session.resolve(alice);
    await waking;
    expect(a.locked.value).toBe(false);
  });
});

const enrolled = {
  owner: alice.owner,
  version: 1,
  hidden: true,
  hideGeneration: 1,
  binding: testBinding(),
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

  it('drops the old PIN binding when a wake cannot read it', async () => {
    const { a, storage } = await lockedDevice();
    vi.mocked(storage.get)
      .mockRejectedValueOnce(new Error('blocked'))
      .mockRejectedValueOnce(new Error('blocked'));
    await a.resume();
    expect(a.failed.value).toBe(true);
    expect(a.locked.value).toBe(true);
    expect(a.credentialTarget()).toBeUndefined();
    await a.resume();
    expect(a.enabled.value).toBe(true);
    expect(a.locked.value).toBe(true);
  });

  it.each(['background', 'idle', 'interaction'])(
    'closes on a clock rollback during %s',
    async (mode) => {
      const { a } = await lockedDevice();
      if (mode === 'background') a.background();
      vi.setSystemTime(Date.now() - 3_600_000);
      if (mode === 'interaction') a.interact(trusted);
      else {
        vi.advanceTimersByTime(mode === 'background' ? 60_000 : 300_000);
        await a.resume();
      }
      expect(a.locked.value).toBe(true);
    },
  );

  it.each([60_000, 300_000])(
    'honours the monotonic deadline when wall time lags at %i',
    async (limit) => {
      const { a } = await lockedDevice();
      if (limit === 60_000) a.background();
      vi.advanceTimersByTime(limit - 1);
      vi.setSystemTime(Date.now() - 1000);
      vi.advanceTimersByTime(1);
      await a.resume();
      expect(a.locked.value).toBe(true);
    },
  );

  it.each(['without a PIN', 'with one'])(
    'asks a device that did not answer again by the clock, %s, and hears of a lock it missed',
    async (how) => {
      const { tab, rows, storage } = device();
      if (how === 'with one') rows.set(alice.owner, enrolled);
      const a = tab();
      await a.setSession(alice);
      if (how === 'with one') await a.unlock(valid);
      // A peer changes the lock while this tab is frozen: its signal is lost.
      rows.set(alice.owner, { ...enrolled, revision: 2 });
      vi.mocked(storage.get).mockRejectedValue(new Error('blocked'));
      await a.resume();
      expect([a.failed.value, a.closed.value]).toEqual([true, how === 'with one']);
      const reads = vi.mocked(storage.get).mock.calls.length;
      await vi.advanceTimersByTimeAsync(5000);
      expect(vi.mocked(storage.get).mock.calls.length).toBeGreaterThan(reads);
      vi.mocked(storage.get).mockImplementation(async (key) => rows.get(key));
      await vi.advanceTimersByTimeAsync(5000);
      expect([a.failed.value, a.closed.value, a.enabled.value]).toEqual([false, true, true]);

      const settled = vi.mocked(storage.get).mock.calls.length;
      await vi.advanceTimersByTimeAsync(60_000);
      expect(storage.get).toHaveBeenCalledTimes(settled);
    },
  );

  it('leaves the device alone in the background, after sign-out and once the record is known to be damaged', async () => {
    const { tab, rows, storage } = device();
    const a = tab();
    await a.setSession(alice);
    const quiet = async () => {
      const reads = vi.mocked(storage.get).mock.calls.length;
      await vi.advanceTimersByTimeAsync(60_000);
      expect(storage.get).toHaveBeenCalledTimes(reads);
    };
    vi.mocked(storage.get).mockRejectedValue(new Error('blocked'));
    await a.resume();
    a.background();
    await quiet();
    await a.resume();
    await a.setSession(null);
    await quiet();
    vi.mocked(storage.get).mockImplementation(async (key) => rows.get(key));
    rows.set(alice.owner, { owner: alice.owner, version: 1, binding: 'broken' });
    await a.setSession(alice);
    expect(a.failed.value).toBe(true);
    await quiet();
  });

  it('leaves a window that stayed on screen open while it is read, but not for longer than one read may take', async () => {
    const { a, storage } = await lockedDevice();
    vi.mocked(storage.get).mockReturnValue(new Promise(() => {}));
    for (let i = 0; i < 4; i++) {
      void a.resume();
      expect(a.closed.value).toBe(false);
      await vi.advanceTimersByTimeAsync(999);
    }
    // Focus that keeps coming back does not buy the unread lock more time.
    void a.resume();
    await vi.advanceTimersByTimeAsync(4);
    expect(a.closed.value).toBe(true);
  });

  it('offers retry after a stuck first read and ignores its eventual answer', async () => {
    const { storage, tab } = device();
    const first = Promise.withResolvers<unknown>();
    vi.mocked(storage.get).mockReturnValueOnce(first.promise);
    const a = tab();
    const starting = a.setSession(alice);
    await vi.advanceTimersByTimeAsync(5000);
    expect(a.covered.value).toBe(true);
    expect(a.failed.value).toBe(true);
    await a.resume();
    expect(a.failed.value).toBe(false);
    expect(a.covered.value).toBe(false);
    first.resolve(enrolled);
    await starting;
    expect(a.enabled.value).toBe(false);
    expect(a.covered.value).toBe(false);
  });

  it('times out a stuck provider read before it can change a retried session', async () => {
    const { a } = await lockedDevice();
    const previous = Promise.withResolvers<PrivacySession>();
    a.read.mockReturnValueOnce(previous.promise);
    const waking = a.resume();
    await vi.advanceTimersByTimeAsync(5000);
    expect(a.failed.value).toBe(true);
    await a.resume();
    expect(await a.unlock(valid)).toBe(true);
    previous.resolve(bob);
    await waking;
    expect(a.covered.value).toBe(false);
  });

  it('revokes both live grants and reports a failed manual lock without inventing a revision', async () => {
    const { a, rows, tab, storage } = await lockedDevice();
    const peer = tab();
    await peer.setSession(alice);
    expect(await peer.unlock(valid)).toBe(true);
    peer.revealHere();
    expect(a.failed.value).toBe(false);
    vi.spyOn(storage, 'update').mockRejectedValueOnce(new Error('quota'));
    expect(await a.lockNow()).toBe(false);
    expect(a.failed.value).toBe(true);
    expect(a.locked.value).toBe(true);
    expect(peer.locked.value).toBe(true);
    expect(rows.get(alice.owner)).toEqual(enrolled);
    expect(await peer.unlock(valid)).toBe(true);
    expect(peer.masked.value).toBe(true);
  });

  it('requires a new check on every wake without session continuity', async () => {
    const { a } = await lockedDevice();
    a.read.mockResolvedValue({ ...alice, sessionId: null });
    await a.resume();
    expect(a.locked.value).toBe(true);
    expect(await a.unlock(valid)).toBe(true);
    await a.resume();
    expect(a.locked.value).toBe(true);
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

  // Sleep stops the monotonic clock, so a timer set before it is still far from done.
  it.each([
    ['forward', 300_000],
    ['back', -3_600_000],
  ])('closes a window that stayed on screen once the clock jumps %s', async (_, jump) => {
    const { a } = await lockedDevice();
    vi.advanceTimersByTime(10_000);
    expect(a.closed.value).toBe(false);
    vi.setSystemTime(Date.now() + jump);
    vi.advanceTimersByTime(2000);
    expect(a.closed.value).toBe(true);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('counts the time asleep and the time awake as one', async () => {
    const { a } = await lockedDevice();
    vi.setSystemTime(Date.now() + 290_000);
    vi.advanceTimersByTime(9999);
    expect(a.closed.value).toBe(false);
    vi.advanceTimersByTime(1);
    expect(a.closed.value).toBe(true);
  });

  it('watches the clock only over an open PIN on screen', async () => {
    const plain = device().tab();
    await plain.setSession(alice);
    expect(vi.getTimerCount()).toBe(0);
    const { a } = await lockedDevice();
    expect(vi.getTimerCount()).toBe(1);
    a.background();
    const wakes = vi.spyOn(globalThis, 'setTimeout');
    vi.advanceTimersByTime(59_999);
    expect(wakes).not.toHaveBeenCalled();
    wakes.mockRestore();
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

describe('owner and device failures', () => {
  it('discards late reads and verifications across switches, including a return to the same owner', async () => {
    const { a, storage } = await lockedDevice();
    const old = Promise.withResolvers<unknown>();
    const reading = Promise.withResolvers<void>();
    vi.mocked(storage.get).mockImplementationOnce(() => {
      reading.resolve();
      return old.promise;
    });
    const restoring = a.resume();
    await reading.promise;
    await a.setSession(bob);
    expect(a.covered.value).toBe(false);
    old.resolve(enrolled);
    await restoring;
    expect(a.masked.value).toBe(false);
    await a.setSession(alice);
    const late = Promise.withResolvers<boolean>();
    const pending = a.unlock(() => late.promise);
    await a.setSession(null);
    expect(a.covered.value).toBe(true);
    await a.setSession(alice);
    late.resolve(true);
    expect(await pending).toBe(false);
    expect(a.locked.value).toBe(true);
  });

  it.each([
    null,
    'bad',
    { ...enrolled, binding: undefined },
    { ...enrolled, binding: {} },
    { ...enrolled, binding: { ...testBinding(), pin: null } },
    { ...enrolled, owner: bob.owner },
    { ...enrolled, version: 2 },
    { ...enrolled, revision: -1 },
    { ...enrolled, hidden: 0 },
  ])('keeps corrupt state closed and offers a retry (%#)', async (bad) => {
    const { rows, tab } = device();
    rows.set(alice.owner, bad);
    const a = tab();
    await a.setSession(alice);
    expect(a.failed.value).toBe(true);
    expect(a.locked.value).toBe(true);
    expect(a.masked.value).toBe(true);
    expect(await a.saveMask(false)).toBe(false);
    expect(rows.get(alice.owner)).toBe(bad);
    rows.set(alice.owner, enrolled);
    await a.resume();
    expect(a.failed.value).toBe(false);
    expect(a.locked.value).toBe(true);
    expect(await a.unlock(valid)).toBe(true);
    await a.setSession(null);
  });

  it('does not restore a grant after a failed read, or mistake a failed save for a reveal', async () => {
    const { a, storage, rows } = await lockedDevice();
    vi.mocked(storage.get).mockRejectedValueOnce(new Error()).mockRejectedValueOnce(new Error());
    await a.resume();
    expect(a.failed.value).toBe(true);
    expect(a.covered.value).toBe(true);
    await a.resume();
    expect(a.locked.value).toBe(true);
    await a.unlock(valid);
    vi.spyOn(storage, 'update').mockRejectedValue(new Error());
    expect(await a.saveMask(false)).toBe(false);
    expect(a.failed.value).toBe(true);
    expect(a.masked.value).toBe(true);
    expect(await a.lockNow()).toBe(false);
    expect(a.locked.value).toBe(true);
    expect(rows.get(alice.owner)).toEqual(enrolled);
  });

  it('keeps a peer masked when an unreadable device recovers after another tab revealed', async () => {
    const { storage, tab } = device();
    const a = tab(),
      peer = tab();
    await Promise.all([a.setSession(alice), peer.setSession(alice)]);
    await a.saveMask(true);
    await a.saveMask(false);
    vi.mocked(storage.get).mockRejectedValueOnce(new Error());
    await peer.resume();
    await peer.resume();
    expect(peer.covered.value).toBe(false);
    expect(peer.masked.value).toBe(true);
  });

  it('checks a credential revision on enrolment, replacement and removal without sharing grants', async () => {
    const { tab, rows } = device();
    const a = tab(),
      peer = tab();
    await Promise.all([a.setSession(alice), peer.setSession(alice)]);
    rows.set(alice.owner, enrolled);
    await a.bindingChanged(alice.owner, 1);
    expect(a.locked.value).toBe(true);
    expect(peer.locked.value).toBe(true);
    expect(await peer.unlock(valid)).toBe(true);
    rows.set(alice.owner, { ...enrolled, revision: 2, binding: testBinding() });
    await a.bindingChanged(alice.owner, 2);
    expect(peer.locked.value).toBe(true);
    rows.set(alice.owner, { ...enrolled, revision: 3, binding: null });
    await a.bindingChanged(alice.owner, 3);
    expect(peer.enabled.value).toBe(false);
    expect(peer.covered.value).toBe(false);
    expect(await peer.unlock(valid)).toBe(false);
  });
});

it('a replacement session cannot bypass a hide missed by the old one', async () => {
  const { tab } = device();
  const a = tab(),
    peer = tab();
  await Promise.all([a.setSession(alice), peer.setSession(alice)]);
  peer.freeze();
  await a.saveMask(true);
  await a.saveMask(false);
  await peer.setSession({ ...alice, sessionId: 'again' });
  expect(peer.masked.value).toBe(true);
});

it.each(['saveMask', 'lockNow'] as const)(
  'rejects a corrupt lock during %s and closes the whole view',
  async (action) => {
    const { a, rows } = await lockedDevice();
    const corrupt = { ...enrolled, binding: { ...testBinding(), pin: null } };
    rows.set(alice.owner, corrupt);
    expect(await (action === 'saveMask' ? a.saveMask(false) : a.lockNow())).toBe(false);
    expect(rows.get(alice.owner)).toBe(corrupt);
    expect(a.locked.value).toBe(true);
    expect(a.failed.value).toBe(true);
  },
);

it('a failed provider read leaves a retry path and never opens a locked view', async () => {
  const { a } = await lockedDevice();
  a.read.mockResolvedValueOnce(null);
  await a.resume();
  expect(a.covered.value).toBe(true);
  expect(a.failed.value).toBe(true);
  await a.resume();
  expect(a.locked.value).toBe(true);
  expect(a.failed.value).toBe(false);
});

it('rejects a hidden preference without a hide generation on wake', async () => {
  const { rows, tab } = device();
  const a = tab();
  await a.setSession(alice);
  expect(a.masked.value).toBe(false);
  rows.set(alice.owner, { ...enrolled, binding: null, revision: 0, hideGeneration: 0 });
  await a.resume();
  expect(a.masked.value).toBe(true);
  expect(a.failed.value).toBe(true);
});

it.each(['owner', 'hide'])('ignores a reveal that completed after a new %s', async (change) => {
  const { storage, tab, rows } = device();
  const a = tab();
  await a.setSession(alice);
  await a.saveMask(true);
  const pending = Promise.withResolvers<void>();
  vi.spyOn(storage, 'update').mockImplementationOnce(async (owner, update) => {
    rows.set(owner, update(rows.get(owner)));
    await pending.promise;
  });
  const result = a.saveMask(false);
  if (change === 'owner') {
    rows.set(bob.owner, { ...enrolled, owner: bob.owner, binding: null, revision: 0 });
    /* Reading for Bob waits for the write in the way, four seconds and no more. */
    vi.useFakeTimers();
    try {
      const changed = a.setSession(bob);
      await vi.advanceTimersByTimeAsync(4000);
      await changed;
    } finally {
      vi.useRealTimers();
    }
  } else await a.saveMask(true);
  pending.resolve();
  expect(await result).toBe(false);
  expect(a.masked.value).toBe(true);
});

it('a late manual lock failure does not mark the new owner’s state as failed', async () => {
  const { a, storage } = await lockedDevice();
  const pending = Promise.withResolvers<void>();
  vi.spyOn(storage, 'update').mockReturnValueOnce(pending.promise);
  const result = a.lockNow();
  await a.setSession(bob);
  pending.reject(new Error('quota'));
  expect(await result).toBe(false);
  expect(a.failed.value).toBe(false);
  expect(a.covered.value).toBe(false);
});

it.each([false, true])(
  'retries a stalled IndexedDB open and closes late connections (PIN: %s)',
  async (pin) => {
    // Keep the real idb-keyval adapter. Only the browser's open and read events are manual.
    function opening(value: unknown) {
      const read = { result: value, onsuccess: () => {} };
      const close = vi.fn();
      const db = { close, transaction: () => ({ objectStore: () => ({ get: () => read }) }) };
      return { request: { result: db, onsuccess: () => {} }, read, close };
    }
    const first = opening(pin ? undefined : enrolled);
    const retry = opening(pin ? enrolled : undefined);
    const open = vi.fn().mockReturnValueOnce(first.request).mockReturnValueOnce(retry.request);
    vi.stubGlobal('indexedDB', { open });
    vi.useFakeTimers();
    try {
      vi.resetModules();
      const { privacyStorage } = await import('@/shared/privacy');
      const state = createPrivacy(privacyStorage, vi.fn(), async () => alice);
      const start = state.setSession(alice);
      await vi.advanceTimersByTimeAsync(5000);
      await start;
      expect(state.failed.value).toBe(true);
      expect(state.covered.value).toBe(true);
      const resumed = state.resume();
      await vi.advanceTimersByTimeAsync(0);
      expect(open).toHaveBeenCalledTimes(2);
      retry.request.onsuccess();
      await vi.advanceTimersByTimeAsync(0);
      expect(state.covered.value).toBe(true);
      retry.read.onsuccess();
      await resumed;
      expect(state.failed.value).toBe(false);
      expect(state.enabled.value).toBe(pin);
      expect(state.covered.value).toBe(pin);

      first.request.onsuccess();
      await vi.advanceTimersByTimeAsync(0);
      first.read.onsuccess();
      await vi.advanceTimersByTimeAsync(0);
      expect(first.close).toHaveBeenCalledOnce();
      expect(retry.close).toHaveBeenCalledOnce();
      expect(state.failed.value).toBe(false);
      expect(state.enabled.value).toBe(pin);
      expect(state.covered.value).toBe(pin);
    } finally {
      vi.useRealTimers();
      vi.unstubAllGlobals();
    }
  },
);

describe('wake without a configured PIN', () => {
  it.each(['provider', 'storage'])(
    'keeps the existing screen on %s read failure only for the same session',
    async (where) => {
      const { tab, storage } = device();
      const a = tab();
      await a.setSession(alice);
      if (where === 'storage') vi.mocked(storage.get).mockRejectedValue(new Error('blocked'));
      else a.read.mockResolvedValue(null);
      await a.resume();
      await a.resume();
      expect(a.failed.value).toBe(true);
      expect(a.locked.value).toBe(false);
      expect(a.masked.value).toBe(false);
      vi.mocked(storage.get).mockRejectedValue(new Error('blocked'));
      await a.setSession(bob);
      expect(a.locked.value).toBe(true);
    },
  );

  it('does not trust an earlier absence of PIN after a peer changed the binding', async () => {
    const { tab, storage } = device();
    const a = tab();
    await a.setSession(alice);
    vi.mocked(storage.get).mockRejectedValue(new Error('blocked'));
    a.receive({ owner: alice.owner, kind: 'lock', revision: 1 });
    await a.resume();
    expect(a.failed.value).toBe(true);
    expect(a.locked.value).toBe(true);
  });
});
