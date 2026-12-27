import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { clearStrandedInstall } from '@/app/stranded-install';

type Slot = 'installing' | 'waiting' | 'active';

function device(slots: Partial<Record<Slot, string>>, files = 0) {
  const worker = (state?: string) =>
    state ? Object.assign(new EventTarget(), { state }) : undefined;
  const registration = {
    installing: worker(slots.installing),
    waiting: worker(slots.waiting),
    active: worker(slots.active),
    unregister: vi.fn(async () => true),
  };
  const saved = { files };
  vi.stubGlobal('navigator', {
    serviceWorker: { getRegistration: vi.fn(async () => registration) },
  });
  vi.stubGlobal('caches', {
    keys: async () => ['workbox-precache-v2-/', 'other'],
    open: async (name: string) => ({
      keys: async () => Array.from({ length: name === 'other' ? 1 : saved.files }),
    }),
  });
  return { registration, saved };
}

describe('an install left by a previous launch', () => {
  beforeEach(() => void vi.useFakeTimers());
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  /** Whether the registration may go on, `false` while it is still being held back. */
  async function run(ms: number) {
    let done = false;
    void clearStrandedInstall().then(() => (done = true));
    await vi.advanceTimersByTimeAsync(ms);
    return done;
  }

  it('is dropped once it has saved nothing for ten seconds', async () => {
    const { registration } = device({ installing: 'installing' });
    expect(await run(9_900)).toBe(false);
    expect(registration.unregister).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(200);
    expect(registration.unregister).toHaveBeenCalledOnce();
  });

  it('is dropped too when an earlier broken install had saved a part', async () => {
    const { registration } = device({ installing: 'installing' }, 12);
    await run(10_100);
    expect(registration.unregister).toHaveBeenCalledOnce();
  });

  it('is left alone while files keep arriving on a slow connection', async () => {
    const { registration, saved } = device({ installing: 'installing' }, 3);
    setTimeout(() => (saved.files = 4), 5_000);
    expect(await run(10_100)).toBe(true);
    expect(registration.unregister).not.toHaveBeenCalled();
  });

  it('is left alone, without waiting, as soon as it moves on', async () => {
    const { registration } = device({ installing: 'installing' });
    const { installing } = registration;
    setTimeout(() => {
      installing!.state = 'installed';
      installing!.dispatchEvent(new Event('statechange'));
    }, 400);
    expect(await run(500)).toBe(true);
    await vi.advanceTimersByTimeAsync(20_000);
    expect(registration.unregister).not.toHaveBeenCalled();
  });

  it.each(['active', 'waiting'] as const)(
    'never touches a registration with a worker that is %s',
    async (slot) => {
      const { registration } = device({ installing: 'installing', [slot]: 'x' });
      expect(await run(0)).toBe(true);
      await vi.advanceTimersByTimeAsync(20_000);
      expect(registration.unregister).not.toHaveBeenCalled();
    },
  );

  it('does not hold the registration back when the browser never answers', async () => {
    const { registration } = device({ installing: 'installing' });
    registration.unregister.mockReturnValue(new Promise(() => undefined));
    expect(await run(12_900)).toBe(false);
    await vi.advanceTimersByTimeAsync(200);
    expect(await run(13_100)).toBe(true);
  });

  it('does not hold the registration back when storage is refused', async () => {
    device({ installing: 'installing' });
    vi.stubGlobal('caches', { keys: () => Promise.reject(new Error('denied')) });
    expect(await run(0)).toBe(true);
  });

  it('has nothing to do on a first visit or without service workers', async () => {
    device({});
    expect(await run(0)).toBe(true);
    vi.stubGlobal('navigator', {});
    expect(await run(0)).toBe(true);
  });
});
