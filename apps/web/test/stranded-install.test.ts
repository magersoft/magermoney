import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { clearStrandedInstall } from '@/app/stranded-install';

type Slot = 'installing' | 'waiting' | 'active';
type Worker = { state: string };

/** A device whose browser answers `update` only when the test says so. */
function device(slots: Partial<Record<Slot, string>>) {
  const worker = (state?: string): Worker | null => (state ? { state } : null);
  let answer!: () => void;
  let refuse!: (error: Error) => void;
  const registration = {
    installing: worker(slots.installing),
    waiting: worker(slots.waiting),
    active: worker(slots.active),
    update: vi.fn(
      () =>
        new Promise<void>((resolve, reject) => {
          answer = resolve;
          refuse = reject;
        }),
    ),
    unregister: vi.fn(async () => true),
  };
  const locks = {
    free: true,
    request: vi.fn((_name: string, _options: LockOptions, run: (lock: unknown) => unknown) =>
      Promise.resolve(run(locks.free ? {} : null)),
    ),
  };
  const service = { getRegistration: vi.fn(async () => registration as unknown) };
  vi.stubGlobal('navigator', { serviceWorker: service, locks });
  return {
    registration,
    locks,
    service,
    answer: () => answer(),
    refuse: () => refuse(new Error()),
  };
}

describe('an install left by a previous launch', () => {
  beforeEach(() => void vi.useFakeTimers());
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  /** Whether the registration may go on, read at any later moment. */
  function start() {
    const state = { done: false };
    void clearStrandedInstall().then(() => (state.done = true));
    return state;
  }
  const settle = () => vi.advanceTimersByTimeAsync(0);

  it('is dropped once the browser has moved past it', async () => {
    const { registration, answer } = device({ installing: 'installing' });
    const launch = start();
    await settle();
    expect(registration.unregister).not.toHaveBeenCalled();
    answer();
    await settle();
    expect(registration.unregister).toHaveBeenCalledOnce();
    expect(launch.done).toBe(true);
  });

  it('is never judged by time while the browser still works on it', async () => {
    const { registration, answer } = device({ installing: 'installing' });
    const worker = registration.installing!;
    start();
    // A stalled file, a busy worker or a phone locked for an hour look the same.
    await vi.advanceTimersByTimeAsync(3_600_000);
    expect(registration.unregister).not.toHaveBeenCalled();
    worker.state = 'activated';
    Object.assign(registration, { installing: null, active: worker });
    answer();
    await settle();
    expect(registration.unregister).not.toHaveBeenCalled();
  });

  it('is left alone when it became the working version as the answer came', async () => {
    const { registration, service, answer } = device({ installing: 'installing' });
    start();
    await settle();
    service.getRegistration.mockImplementation(async () => {
      Object.assign(registration, { active: registration.installing, installing: null });
      return registration;
    });
    answer();
    await settle();
    expect(registration.unregister).not.toHaveBeenCalled();
  });

  it('is left alone when another window has already replaced it', async () => {
    const { registration, service, answer } = device({ installing: 'installing' });
    start();
    await settle();
    const fresh = { installing: { state: 'installing' }, unregister: vi.fn() };
    service.getRegistration.mockResolvedValue(fresh);
    answer();
    await settle();
    expect(registration.unregister).not.toHaveBeenCalled();
    expect(fresh.unregister).not.toHaveBeenCalled();
  });

  it('is left alone without a connection, when it could not be started again', async () => {
    const { registration, refuse } = device({ installing: 'installing' });
    const launch = start();
    await settle();
    refuse();
    await settle();
    expect(registration.unregister).not.toHaveBeenCalled();
    expect(launch.done).toBe(true);
  });

  it('is left to the window that is already looking at it', async () => {
    const { registration, locks } = device({ installing: 'installing' });
    locks.free = false;
    const launch = start();
    await settle();
    expect(registration.update).not.toHaveBeenCalled();
    expect(launch.done).toBe(true);
  });

  it('is left alone where windows cannot take turns', async () => {
    const { registration, service } = device({ installing: 'installing' });
    vi.stubGlobal('navigator', { serviceWorker: service });
    const launch = start();
    await settle();
    expect(registration.update).not.toHaveBeenCalled();
    expect(registration.unregister).not.toHaveBeenCalled();
    expect(launch.done).toBe(true);
  });

  it.each(['active', 'waiting'] as const)(
    'never touches a registration with a worker that is %s',
    async (slot) => {
      const { registration } = device({ installing: 'installing', [slot]: 'x' });
      const launch = start();
      await settle();
      expect(launch.done).toBe(true);
      expect(registration.update).not.toHaveBeenCalled();
      expect(registration.unregister).not.toHaveBeenCalled();
    },
  );

  it('does not hold the first visit or a browser without workers', async () => {
    const { service } = device({});
    service.getRegistration.mockResolvedValue(undefined);
    const first = start();
    await settle();
    expect(first.done).toBe(true);
    vi.stubGlobal('navigator', {});
    const without = start();
    await settle();
    expect(without.done).toBe(true);
  });

  it('does not hold the registration when the browser refuses to answer', async () => {
    const { service } = device({});
    service.getRegistration.mockRejectedValue(new Error('denied'));
    const launch = start();
    await settle();
    expect(launch.done).toBe(true);
  });
});
