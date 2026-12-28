import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { onlineManager } from '@tanstack/vue-query';
import { UNSAVED_KEY } from '@/shared/api/unsaved-writes';
import ru from '../src/locales/ru.json';
import { testBinding } from './fixtures/privacy';
import { privacyDevice } from './fixtures/privacy-tab';

/**
 * TASK-122: who is invited to the first run, and when. Taking the screen from
 * somebody who has data is worse than never offering, so every doubt ends at
 * Home, and the invitation waits for the next visit there.
 */
type Listener = (event: string, session: unknown) => void;
const device = vi.hoisted(() => ({
  session: null as { access_token: string; user: { id: string; email: string } } | null,
  listener: undefined as Listener | undefined,
}));
vi.mock('@/modules/auth/infrastructure/auth-client', () => ({
  createClient: () => ({
    auth: {
      getSession: async () => ({ data: { session: device.session }, error: null }),
      onAuthStateChange: (listener: Listener) => {
        device.listener = listener;
        return { data: { subscription: { unsubscribe: () => undefined } } };
      },
    },
  }),
}));

const { $, A, B, done, fakeServer, offer, openApp, press, sessionOf, settle } =
  await import('./fixtures/first-run-app');
const { PROFILE_KEY } = await import('../src/modules/profile/index.js');

const says = (event: string, session: typeof device.session) => {
  device.session = session;
  device.listener?.(event, session);
};
const FIRST = '/start/currencies';

let server: ReturnType<typeof fakeServer>;
let running: Awaited<ReturnType<typeof openApp>> | undefined;
const open = async (over: Partial<Parameters<typeof openApp>[0]> = {}) =>
  (running = await openApp({ server, ...over }));
const here = () => running!.router.currentRoute.value.path;
/** The wizard is a file of its own, and the first test to need it waits for it. */
const shows = (heading: string) =>
  vi.waitFor(() => expect($('main h1')?.textContent?.trim()).toBe(heading), { timeout: 5000 });
/** What this device's profile says of the first run. */
const stamp = () =>
  running!.queryClient.getQueryData<{ onboardingCompletedAt: string | null }>(PROFILE_KEY)
    ?.onboardingCompletedAt;
const go = async (path: string) => {
  await running!.router.push(path);
  await settle();
};
function later<T>() {
  let give!: (value: T) => void;
  const promise = new Promise<T>((resolve) => (give = resolve));
  return { promise, give };
}
function turn(state: 'hidden' | 'visible') {
  Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => state });
  document.dispatchEvent(new Event('visibilitychange'));
}
const pin = (store: ReturnType<typeof privacyDevice>, over: object = {}) =>
  store.rows.set(A, {
    version: 1,
    owner: A,
    hidden: false,
    hideGeneration: 0,
    revision: 1,
    binding: testBinding(),
    ...over,
  });

beforeEach(() => {
  server = fakeServer();
  device.session = sessionOf(A);
  onlineManager.setOnline(true);
  turn('visible');
});
afterEach(async () => {
  vi.useRealTimers();
  await running?.close();
  running = undefined;
  onlineManager.setOnline(true);
});

describe('the order: session, lock, mask, Home', () => {
  it('invites a person with nothing yet, on their first visit home', async () => {
    await open();
    expect(server.actions()).toEqual(['check']);
    // It goes as the person who was asked about, whatever the device holds by then.
    expect(server.asked[0]!.owner).toBe(A);
    expect(here()).toBe(FIRST);
    await shows(ru.firstRun.currencies.title);
  });

  it('asks nothing while nobody is signed in, and invites after the sign-in', async () => {
    device.session = null;
    await open();
    expect(here()).toBe('/sign-in');
    expect(server.asked).toEqual([]);

    says('SIGNED_IN', sessionOf(A));
    await settle();
    expect(here()).toBe(FIRST);
  });

  it('asks nothing behind the lock, and invites once it is open', async () => {
    const store = privacyDevice();
    pin(store);
    await open({ store });
    expect($('[data-slot="lock-screen"]')).not.toBeNull();
    expect(server.asked).toEqual([]);
    expect(here()).toBe('/');

    await running!.privacy.unlock(async () => true);
    await settle();
    expect(here()).toBe(FIRST);
  });

  it('waits until it is known whether amounts are hidden, and opens with them hidden', async () => {
    const store = privacyDevice();
    pin(store, { binding: null, hidden: true, hideGeneration: 1 });
    const read = later<unknown>();
    vi.spyOn(store.storage, 'get').mockReturnValueOnce(read.promise);
    await open({ store });
    expect(server.asked).toEqual([]);

    read.give(store.rows.get(A));
    await settle();
    expect(running!.privacy.hidden.value).toBe(true);
    await vi.waitFor(() => expect(here()).toBe(FIRST));
  });
});

describe('where the person was going', () => {
  it('comes first: the question waits for the first visit home', async () => {
    await open({ path: '/accounts' });
    expect(here()).toBe('/accounts');
    expect(server.asked).toEqual([]);

    await go('/');
    expect(here()).toBe(FIRST);
  });

  it('is kept when they have left home before the answer', async () => {
    const answer = later<Response>();
    server.onboarding = () => answer.promise;
    await open();
    await go('/plan');
    answer.give(offer());
    await settle();
    expect(here()).toBe('/plan');
    expect(server.asked[0]!.signal?.aborted).toBe(true);
  });
});

describe('somebody who has data', () => {
  it('stays home, and the device learns it once', async () => {
    server.onboarding = () => done();
    await open();
    expect(here()).toBe('/');
    expect(stamp()).toBeTruthy();

    await go('/accounts');
    await go('/');
    expect(server.actions()).toEqual(['check']);
  });

  it('is not even asked about when the profile says they are done', async () => {
    server.me.onboardingCompletedAt = '2026-01-01T00:00:00.000Z';
    await open({ before: (qc) => qc.setQueryData(PROFILE_KEY, server.me) });
    expect(server.asked).toEqual([]);
    expect(here()).toBe('/');
  });

  it('is not taken from a write that is only on this device', async () => {
    await open({
      before: (qc) =>
        void qc.getMutationCache().build(
          qc,
          { mutationKey: ['accounts', 'create'] },
          {
            context: undefined,
            data: undefined,
            error: null,
            failureCount: 0,
            failureReason: null,
            isPaused: true,
            status: 'pending',
            submittedAt: 1,
            variables: { ownerId: A },
          },
        ),
    });
    expect(server.asked).toEqual([]);
    expect(here()).toBe('/');
  });

  it('is not taken from a write the server refused, one that came up during the question too', async () => {
    const refused = [{ id: 'w', variables: { ownerId: A } }];
    const answer = later<Response>();
    server.onboarding = () => answer.promise;
    await open();
    running!.queryClient.setQueryData(UNSAVED_KEY, refused);
    answer.give(offer());
    await settle();
    expect(here()).toBe('/');

    await go('/accounts');
    await go('/');
    expect(server.actions()).toEqual(['check']);
  });
});

describe('no answer in time', () => {
  it('leaves home alone after four seconds and asks on the next visit', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const answer = later<Response>();
    server.onboarding = () => answer.promise;
    await open();
    expect(server.actions()).toEqual(['check']);
    await vi.advanceTimersByTimeAsync(4000);
    expect(server.asked[0]!.signal?.aborted).toBe(true);
    answer.give(offer());
    await settle();
    expect(here()).toBe('/');

    server.onboarding = () => offer();
    await go('/accounts');
    await go('/');
    expect(here()).toBe(FIRST);
  });

  it.each(['pointerdown', 'keydown', 'wheel', 'touchstart'])(
    'does not take the screen from under a %s',
    async (type) => {
      const answer = later<Response>();
      server.onboarding = () => answer.promise;
      await open();
      $('#any')!.dispatchEvent(new Event(type, { bubbles: true }));
      answer.give(offer());
      await settle();
      expect(here()).toBe('/');
    },
  );

  it.each<[string, () => Response | Promise<Response>]>([
    ['the network fails', () => Promise.reject(new TypeError('Failed to fetch'))],
    ['the server fails', () => new Response('{}', { status: 503 })],
    ['the answer is not one', () => new Response('[]')],
  ])('leaves home alone when %s, and asks on the next visit', async (_, answer) => {
    server.onboarding = answer;
    await open();
    expect(here()).toBe('/');
    expect($('main h1')?.textContent).toBe('home');

    server.onboarding = () => offer();
    await go('/accounts');
    await go('/');
    expect(here()).toBe(FIRST);
  });

  it('does not ask without a connection, nor when it comes back over an open home', async () => {
    onlineManager.setOnline(false);
    await open();
    expect(server.asked).toEqual([]);
    onlineManager.setOnline(true);
    await settle();
    expect(here()).toBe('/');

    await go('/accounts');
    await go('/');
    expect(here()).toBe(FIRST);
  });

  it('drops the answer that came behind the lock, and does not ask again on opening it', async () => {
    const store = privacyDevice();
    pin(store);
    const answer = later<Response>();
    server.onboarding = () => answer.promise;
    await open({ store });
    await running!.privacy.unlock(async () => true);
    await settle();
    expect(server.actions()).toEqual(['check']);

    // A sheet may be half filled over Home: the way back from the lock is to it.
    await running!.privacy.lockNow();
    answer.give(offer());
    await settle();
    await running!.privacy.unlock(async () => true);
    await settle();
    expect(here()).toBe('/');
    expect(server.actions()).toEqual(['check']);
  });
});

describe('somebody else at the device', () => {
  it('gets their own question, and never the answer about the person before', async () => {
    const forA = later<Response>();
    server.onboarding = () => (server.asked.length === 1 ? forA.promise : done());
    await open();
    says('SIGNED_IN', sessionOf(B));
    await settle();
    forA.give(offer());
    await settle();
    expect(server.asked.map((a) => a.owner)).toEqual([A, B]);
    expect(here()).toBe('/');
  });

  it('is not taken for done because the person before is', async () => {
    const forA = later<Response>();
    server.onboarding = () => (server.asked.length === 1 ? forA.promise : offer());
    await open();
    says('SIGNED_IN', sessionOf(B));
    await settle();
    expect(here()).toBe(FIRST);
    forA.give(done());
    await settle();
    expect(stamp()).toBeNull();
    expect(here()).toBe(FIRST);
  });

  it('is not left in the first run of the person before', async () => {
    await open();
    expect(here()).toBe(FIRST);
    server.onboarding = () => done();
    says('SIGNED_IN', sessionOf(B));
    await settle();
    expect(here()).toBe('/');
  });
});

describe('an invitation nobody has touched', () => {
  const comeBack = async () => {
    turn('hidden');
    turn('visible');
    await settle();
  };

  it('goes away once the first run is over in another tab', async () => {
    await open();
    server.onboarding = () => done();
    await comeBack();
    expect(server.actions()).toEqual(['check', 'check']);
    expect(here()).toBe('/');
  });

  it('stays when there is no telling', async () => {
    await open();
    server.onboarding = () => Promise.reject(new TypeError('Failed to fetch'));
    await comeBack();
    expect(here()).toBe(FIRST);
  });

  it('is a run after the first press, and another tab does not end it', async () => {
    await open();
    $('main')!.dispatchEvent(new Event('pointerdown', { bubbles: true }));
    server.onboarding = () => done();
    await comeBack();
    expect(server.actions()).toEqual(['check']);
    expect(here()).toBe(FIRST);
  });

  it('is a run also when the press came while the other tab was being asked about', async () => {
    await open();
    const word = later<Response>();
    server.onboarding = () => word.promise;
    await comeBack();
    $('main')!.dispatchEvent(new Event('pointerdown', { bubbles: true }));
    word.give(done());
    await settle();
    expect(server.actions()).toEqual(['check', 'check']);
    expect(here()).toBe(FIRST);
  });

  it('is asked about again after the lock, and typing the PIN is not a press in it', async () => {
    const store = privacyDevice();
    pin(store);
    await open({ store });
    await running!.privacy.unlock(async () => true);
    await settle();
    expect(here()).toBe(FIRST);

    await running!.privacy.lockNow();
    await settle();
    document.body.dispatchEvent(new Event('keydown', { bubbles: true }));
    server.onboarding = () => done();
    await running!.privacy.unlock(async () => true);
    await settle();
    expect(here()).toBe('/');
  });
});

describe('leaving', () => {
  it('by Back on the first step goes home, says nothing to the server and is not asked again', async () => {
    await open();
    await press('nav-back');
    expect(here()).toBe('/');
    await go('/accounts');
    await go('/');
    expect(here()).toBe('/');
    expect(server.actions()).toEqual(['check']);
  });

  it('is not remembered across a reload: with nothing saved it starts from the first step', async () => {
    await open({ path: '/start/accounts' });
    expect(server.actions()).toEqual(['check']);
    expect(here()).toBe(FIRST);
  });

  it('ends at home after a reload once something is saved', async () => {
    server.onboarding = () => done();
    await open({ path: '/start/accounts' });
    expect(here()).toBe('/');
  });

  it('gives a step no screen of its own without a run', async () => {
    onlineManager.setOnline(false);
    await open({ path: '/start/accounts' });
    expect(here()).toBe('/');
    expect($('[data-testid="first-run"]')).toBeNull();
  });
});

describe('from settings', () => {
  it('opens from the first step whatever is saved, and asks the server nothing', async () => {
    server.me.onboardingCompletedAt = '2026-01-01T00:00:00.000Z';
    await open({
      path: '/settings',
      before: (qc) => qc.setQueryData(PROFILE_KEY, server.me),
    });
    await go('/start');
    expect(here()).toBe(FIRST);
    turn('hidden');
    turn('visible');
    await settle();
    expect(here()).toBe(FIRST);
    expect(server.asked).toEqual([]);

    running!.router.back();
    await settle();
    expect(here()).toBe('/settings');
  });
});
