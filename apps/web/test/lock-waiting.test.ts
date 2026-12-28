import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createApp, ref, type App } from 'vue';
import { flushPromises } from '@vue/test-utils';
import {
  createPrivacy,
  PRIVACY_KEY,
  privacyStorage,
  type Privacy,
  type PrivacyRecord,
} from '../src/shared/privacy';
import { privacyDevice } from './fixtures/privacy-tab';
import ru from '../src/locales/ru.json';

/**
 * A PIN typed, or the device's check pressed, while the code of the check is
 * still on its way. What has shut the lock again since then ends the wait too.
 * The PIN module is real: whose lock it asks, and who pays for a mistake, is
 * the point.
 */

/** A file that is held for as long as a test wants. */
const held = vi.hoisted(() => ({ arrives: undefined as Promise<void> | undefined }));
vi.mock('../src/shared/layout/lazy-component.js', async (actual) => {
  const real = await actual<typeof import('../src/shared/layout/lazy-component.js')>();
  const retryingImport: typeof real.retryingImport = (importer, name) => {
    const load = real.retryingImport(importer, name);
    return async () => {
      await held.arrives;
      return load();
    };
  };
  return { ...real, retryingImport };
});
vi.mock('../src/shared/layout/start-wait.js', { spy: true });
/** The device's storage, slow for as long as a test wants. */
const device = {
  answers: undefined as Promise<void> | undefined,
  /** The same, for one operation at a time. */
  next: undefined as (() => Promise<void> | undefined) | undefined,
};
const question = vi.hoisted(() => vi.fn(async () => undefined));
vi.mock('../src/modules/device-lock/infrastructure/webauthn.js', async (actual) => ({
  ...(await actual<object>()),
  available: () => true,
  supported: async () => true,
  assertPasskey: question,
}));

const { default: LockScreen } = await import('../src/app/LockScreen.vue');
const { endOpening } = await import('../src/shared/layout/start-wait.js');
const { default: UnlockMethods } = await import('../src/app/UnlockMethods.vue');
const { UNLOCK_METHODS_KEY } = await import('../src/app/lock-gate.js');
const { i18n } = await import('../src/app/i18n.js');
const { PIN_RESET_KEY } = await import('../src/modules/auth/index.js');
const { createDeviceLock } = await import('../src/modules/device-lock/index.js');

const A = '99999999-9999-4999-8999-999999999999';
const B = '88888888-8888-4888-8888-888888888888';
const PIN = '135790';
const TEN_MINUTES = 600_000;
const passkey = {
  id: 'AAAA',
  handle: 'A'.repeat(43),
  publicKey: 'A'.repeat(122),
  rpId: 'localhost',
  algorithm: -7 as const,
};

let app: App | undefined;
let store: ReturnType<typeof privacyDevice>;
let privacy: Privacy;
let session: { owner: string; sessionId: string } | null;
let arrive!: () => void;
let refuse!: (error: Error) => void;

const $ = <T extends HTMLElement = HTMLElement>(id: string) =>
  document.querySelector<T>(`[data-testid="${id}"]`);
const field = () => document.querySelector<HTMLInputElement>('[data-slot="pin-field"] input');
/** Digests being worked out: a thread of their own does it, for as long as the machine needs. */
let deriving = 0;
/** What is under way comes to its end, a digest included, however many turns that takes. */
const settle = async () => {
  for (let quiet = 0; quiet < 12; quiet = deriving ? 0 : quiet + 1) {
    await flushPromises();
    await new Promise((done) => setImmediate(done));
  }
};
const signIn = (owner: string | null) => {
  session = owner ? { owner, sessionId: `of-${owner}` } : null;
  return privacy.setSession(session);
};
const row = (owner: string) => store.rows.get(owner) as PrivacyRecord;
async function enrolled(owner: string, pin: string) {
  const tab = await store.tab(owner);
  expect((await createDeviceLock(tab).enroll(pin, pin)).isOk()).toBe(true);
  store.rows.set(owner, { ...row(owner), binding: { ...row(owner).binding!, passkey } });
}

/** The closed screen of A, with the file of the check not here yet. */
async function open() {
  held.arrives = new Promise((resolve, reject) => ((arrive = resolve), (refuse = reject)));
  privacy = createPrivacy(
    store.storage,
    () => undefined,
    async () => session,
  );
  await signIn(A);
  app = createApp(LockScreen).use(i18n);
  app.provide(PRIVACY_KEY, privacy);
  app.provide(PIN_RESET_KEY, { state: ref(null), cancel: vi.fn() } as never);
  app.provide(UNLOCK_METHODS_KEY, UnlockMethods);
  const host = document.createElement('div');
  document.body.append(host);
  app.mount(host);
  await settle();
}

/** Both ways in, each asked before its code has come. */
const ways = [
  [
    'PIN',
    async () => {
      field()!.value = PIN;
      field()!.dispatchEvent(new Event('input'));
      await settle();
      // Gone if the lock has opened already.
      expect(field()?.value ?? PIN).toBe(PIN);
    },
  ],
  [
    'device check',
    async () => {
      $('lock-passkey')!.click();
      await settle();
    },
  ],
] as const;

const later = (ms: number) => {
  vi.useFakeTimers({ toFake: ['Date', 'performance'] });
  vi.setSystemTime(Date.now() + ms);
};
/** Another tab of the same person shuts the lock, and says so. */
async function lockedElsewhere() {
  const revision = row(A).revision + 1;
  store.rows.set(A, { ...row(A), revision });
  privacy.receive({ owner: A, kind: 'lock', revision });
}
const shutting = [
  ['the app has left the screen', async () => privacy.background()],
  ['another tab has shut the lock', lockedElsewhere],
  ['another person has signed in', () => signIn(B)],
  [
    'the session has lapsed and another person has signed in',
    async () => {
      await signIn(null);
      await settle();
      await signIn(B);
    },
  ],
] as const;

beforeEach(async () => {
  i18n.global.locale.value = 'ru';
  store = privacyDevice();
  const { get, update } = store.storage;
  store.storage.get = async (owner) => {
    await (device.next?.() ?? device.answers);
    return get(owner);
  };
  store.storage.update = async (owner, change) => {
    await (device.next?.() ?? device.answers);
    return update(owner, change);
  };
  vi.spyOn(privacyStorage, 'get').mockImplementation(store.storage.get);
  vi.spyOn(privacyStorage, 'update').mockImplementation(store.storage.update);
  const derive = crypto.subtle.deriveBits.bind(crypto.subtle);
  vi.spyOn(crypto.subtle, 'deriveBits').mockImplementation(async (params, key, length) => {
    deriving++;
    try {
      return await derive({ ...(params as Pbkdf2Params), iterations: 1 }, key, length);
    } finally {
      deriving--;
    }
  });
  question.mockClear();
  await enrolled(A, PIN);
});
afterEach(() => {
  held.arrives = device.answers = device.next = undefined;
  app?.unmount();
  app = undefined;
  document.body.innerHTML = '';
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.mocked(endOpening).mockClear();
});

describe.each(ways)('a %s that waits for its code', (_, ask) => {
  const nothingOpened = () => {
    expect(privacy.locked.value).toBe(true);
    expect(question).not.toHaveBeenCalled();
    expect($('lock-cancel')).toBeNull();
    expect(field()?.value ?? '').toBe('');
  };

  it('opens the lock when the code is here in time', async () => {
    await open();
    await ask();
    expect($('lock-cancel')).not.toBeNull();
    arrive();
    await settle();
    expect(privacy.locked.value).toBe(false);
  });

  it.each(shutting)('ends at once when %s, and the late code opens nothing', async (_, shut) => {
    await enrolled(B, PIN);
    await open();
    await ask();
    await shut();
    await settle();
    // Before the file: it may never come, and the digits would stand there for good.
    nothingOpened();

    arrive();
    await settle();
    nothingOpened();
  });

  it('opens nothing after ten minutes away, once the person is back', async () => {
    await open();
    await ask();
    privacy.background();
    later(TEN_MINUTES);
    await privacy.resume();
    arrive();
    await settle();
    nothingOpened();
  });

  it('opens nothing when nobody has touched the screen for longer than the lock allows', async () => {
    await open();
    await ask();
    later(TEN_MINUTES);
    arrive();
    await settle();
    nothingOpened();
  });

  it('takes a new try after the wait has ended', async () => {
    await open();
    await ask();
    privacy.background();
    await privacy.resume();
    await settle();
    await ask();
    expect($('lock-cancel')).not.toBeNull();
    arrive();
    await settle();
    expect(privacy.locked.value).toBe(false);
  });
});

it.each([
  ['the same PIN', PIN, false],
  ['another PIN', '246801', false],
  ['the same PIN, after the session has lapsed', PIN, true],
  ['another PIN, after the session has lapsed', '246801', true],
])('never asks the next person’s lock: %s', async (_, theirs, lapsed) => {
  await enrolled(B, theirs);
  await open();
  await ways[0][1]();
  if (lapsed) {
    await signIn(null);
    await settle();
  }
  await signIn(B);
  await settle();
  arrive();
  await settle();
  expect(privacy.locked.value).toBe(true);
  expect(row(B).binding!.failures).toBe(0);
  expect(row(A).binding!.failures).toBe(0);
  expect(document.body.textContent).not.toContain(ru.lock.wrong);
});

it('erases the PIN in the background also while a device that does not answer checks it', async () => {
  await open();
  arrive();
  await settle();
  vi.mocked(privacyStorage.get).mockImplementation(() => new Promise(() => undefined));
  field()!.value = PIN;
  field()!.dispatchEvent(new Event('input'));
  await settle();
  expect(field()!.value).toBe(PIN);
  privacy.background();
  await settle();
  expect(field()!.value).toBe('');
  expect($('lock-cancel')).toBeNull();
});

/**
 * TASK-156: the screen is closed already, and the record of the lock is still
 * being read. A press in that moment is not lost without a word.
 */
describe.each(ways)('a %s right after the lock has shut', (way, ask) => {
  const said = () =>
    [...document.querySelectorAll('[role="alert"]')].map((el) => el.textContent?.trim()).join(' ');
  let answer!: () => void;
  const stall = () => (device.answers = new Promise((resolve) => (answer = resolve)));
  /** The closed screen of A with everything loaded. */
  async function ready() {
    await open();
    arrive();
    await settle();
  }
  /** The lock as another change has left it: with a key of its own. */
  function changed() {
    const { binding, revision } = row(A);
    store.rows.set(A, {
      ...row(A),
      revision: revision + 1,
      binding: { ...binding!, passkey: { ...passkey, id: 'BBBB' } },
    });
    return revision + 1;
  }
  const changes = [
    ['in this tab', () => void privacy.bindingChanged(A, changed())],
    ['in another tab', () => privacy.receive({ owner: A, kind: 'lock', revision: changed() })],
  ] as const;
  const closedAndQuiet = () => {
    expect(privacy.locked.value).toBe(true);
    expect(question).not.toHaveBeenCalled();
    expect($('lock-cancel')).toBeNull();
    expect(field()?.value ?? '').toBe('');
  };

  it.each(changes)('waits for the record and opens, after a change %s', async (_, change) => {
    await ready();
    stall();
    change();
    await ask();
    expect(privacy.locked.value).toBe(true);
    expect(question).not.toHaveBeenCalled();
    // It is said that the check is on, and there is a way out of it.
    expect($('lock-cancel')).not.toBeNull();

    answer();
    await settle();
    expect(privacy.locked.value).toBe(false);
    // The key is the one of the new lock.
    if (way !== 'PIN')
      expect(question.mock.calls).toEqual([[{ ...passkey, id: 'BBBB' }, expect.anything()]]);
  });

  it('opens, or says that it did not, while the screen is being closed by hand', async () => {
    await ready();
    expect(await privacy.unlock(async () => true)).toBe(true);
    await settle();
    stall();
    void privacy.lockNow();
    await settle();
    await ask();
    answer();
    await settle();
    expect(privacy.locked.value).toBe(true);
    expect(said()).toBe(ru.lock.unfinished);
    expect(field()!.value).toBe('');
    question.mockClear();
    await ask();
    expect(privacy.locked.value).toBe(false);
  });

  it('opens, or says that it did not, when the lock was changed while the app was away', async () => {
    await ready();
    privacy.background();
    changed();
    stall();
    void privacy.resume();
    await ask();
    answer();
    await settle();
    expect(privacy.locked.value).toBe(true);
    expect(said()).toBe(ru.lock.unfinished);
    await ask();
    expect(privacy.locked.value).toBe(false);
  });

  it('opens on coming back to a lock nobody has changed, while it is read again', async () => {
    await ready();
    privacy.background();
    stall();
    void privacy.resume();
    await ask();
    expect($('lock-cancel')).not.toBeNull();
    answer();
    await settle();
    expect(privacy.locked.value).toBe(false);
  });

  it.each(shutting)('still ends when %s while the record is read', async (name, shut) => {
    await enrolled(B, PIN);
    await ready();
    stall();
    changes[0][1]();
    await ask();
    const shutting = shut();
    await settle();
    closedAndQuiet();
    answer();
    await shutting;
    await settle();
    closedAndQuiet();
    expect(row(A).binding!.failures).toBe(0);
    expect(row(B).binding!.failures).toBe(0);
    // Another person hears nothing of a check that was not theirs.
    expect(said()).toBe(name.includes('person') ? '' : ru.lock.unfinished);
  });

  it('opens nothing when the record comes after the idle limit', async () => {
    await ready();
    stall();
    changes[0][1]();
    await ask();
    later(TEN_MINUTES);
    answer();
    await settle();
    closedAndQuiet();
    expect(said()).toBe(ru.lock.unfinished);
  });

  it('is called off by the person without a word', async () => {
    await ready();
    stall();
    changes[0][1]();
    await ask();
    $('lock-cancel')!.click();
    answer();
    await settle();
    closedAndQuiet();
    expect(said()).toBe('');
  });

  describe('on a slow device', () => {
    const wait = async (ms: number) => {
      await vi.advanceTimersByTimeAsync(ms);
      await settle();
    };
    async function pressed(answers: () => Promise<void>) {
      await ready();
      vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'performance', 'Date'] });
      device.answers = answers();
      changes[0][1]();
      await ask();
    }
    const after = (ms: number) => () => new Promise<void>((resolve) => setTimeout(resolve, ms));

    it('opens when the record takes a second', async () => {
      await pressed(after(1000));
      await wait(1000);
      expect(privacy.locked.value).toBe(false);
    });

    it.each([5000, 30_000])(
      'says what is wrong when it takes %i ms, and opens once the device answers',
      async (ms) => {
        await pressed(after(ms));
        await wait(4000);
        closedAndQuiet();
        expect(said()).toContain(ru.privacyUnavailable.title);
        expect($('lock-retry')).not.toBeNull();
        expect($('lock-forgot')!.textContent).toContain(ru.lock.recover);

        // It is asked again by itself, and the press before is not remembered.
        await wait(ms + 5000);
        closedAndQuiet();
        expect(said()).toBe('');
        await ask();
        expect(privacy.locked.value).toBe(false);
      },
    );

    it('says what is wrong when the device refuses', async () => {
      await pressed(() => Promise.reject(new Error('refused')));
      closedAndQuiet();
      expect(said()).toContain(ru.privacyUnavailable.title);
      device.answers = undefined;
      $('lock-retry')!.click();
      await settle();
      await ask();
      expect(privacy.locked.value).toBe(false);
    });
  });
});

/**
 * The device can stop answering at any step of the check itself. A right PIN
 * and a right key are no way in once the lock has been shut meanwhile, or once
 * nobody has been here for longer than the lock allows.
 */
describe.each(ways)('a %s on a device that stops answering in the middle', (way, ask) => {
  const steps = [
    ['reads the lock', 1],
    ['keeps the outcome', 2],
    ['reads the lock for the last time', 3],
  ] as const;
  /** The check has come to its nth operation, and waits there. */
  async function stopped(nth: number) {
    await open();
    arrive();
    await settle();
    let release!: () => void;
    const stop = new Promise<void>((resolve) => (release = resolve));
    let count = 0;
    device.next = () => (++count === nth ? stop : undefined);
    await ask();
    expect(count).toBe(nth);
    expect(privacy.locked.value).toBe(true);
    if (way !== 'PIN') expect(question).toHaveBeenCalledOnce();
    return async () => {
      release();
      await settle();
    };
  }

  describe.each(steps)('as it %s', (_, nth) => {
    it('opens when the device answers in time', async () => {
      const answer = await stopped(nth);
      await answer();
      expect(privacy.locked.value).toBe(false);
    });

    it.each([
      ['ten minutes', TEN_MINUTES],
      ['a clock set back', -TEN_MINUTES],
    ])('opens nothing after %s', async (_, ms) => {
      const answer = await stopped(nth);
      later(ms);
      await answer();
      expect(privacy.locked.value).toBe(true);
      expect(field()!.value).toBe('');
      expect(document.body.textContent).toContain(ru.lock.unfinished);
    });

    it.each(shutting)('opens nothing when %s', async (_, shut) => {
      await enrolled(B, PIN);
      const answer = await stopped(nth);
      const shutting = shut();
      await settle();
      expect($('lock-cancel')).toBeNull();
      expect(field()?.value ?? '').toBe('');
      await answer();
      await shutting;
      await settle();
      expect(privacy.locked.value).toBe(true);
      expect(row(A).binding!.failures).toBe(0);
      expect(row(B).binding!.failures).toBe(0);
    });
  });
});

it.each(ways)(
  'erases the digits and ends a %s that hangs, once nobody has been here',
  async (way, ask) => {
    await open();
    arrive();
    await settle();
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'performance', 'Date'] });
    // A read of the lock has a limit of its own. The PIN's first read has none, nor has a person.
    if (way === 'PIN') device.next = () => new Promise(() => undefined);
    else question.mockReturnValueOnce(new Promise(() => undefined));
    await ask();
    await vi.advanceTimersByTimeAsync(299_000);
    await settle();
    expect($('lock-cancel')).not.toBeNull();
    await vi.advanceTimersByTimeAsync(1000);
    await settle();
    expect($('lock-cancel')).toBeNull();
    expect(field()!.value).toBe('');
    expect(document.body.textContent).toContain(ru.lock.unfinished);
  },
);

describe('the device’s own question that waits for the person', () => {
  /** Asked, and answered with a yes when the test wants it. */
  async function asked() {
    await enrolled(B, PIN);
    await open();
    arrive();
    await settle();
    let yes!: () => void;
    question.mockReturnValueOnce(new Promise((resolve) => (yes = () => resolve(undefined))));
    await ways[1][1]();
    expect(question).toHaveBeenCalledOnce();
    return async () => {
      yes();
      await settle();
      expect(privacy.locked.value).toBe(true);
      expect($('lock-cancel')).toBeNull();
    };
  }
  it.each(shutting)('opens nothing when %s', async (_, shut) => {
    const answer = await asked();
    await shut();
    await settle();
    await answer();
  });
  it.each([TEN_MINUTES, -TEN_MINUTES])('opens nothing %i ms later', async (ms) => {
    const answer = await asked();
    later(ms);
    await answer();
  });
});

it('tells of a code that is late without a try, and offers a reload until it comes', async () => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  await open();
  await vi.advanceTimersByTimeAsync(9_999);
  await settle();
  expect($('lock-reload')).toBeNull();
  await vi.advanceTimersByTimeAsync(1);
  await settle();
  expect(document.querySelector('[role="status"]')?.textContent).toContain(ru.lock.loading);
  expect($('lock-reload')).not.toBeNull();
  expect(field()).not.toBeNull();

  // A try under way has a line of its own, and there is one of everything.
  field()!.value = PIN;
  field()!.dispatchEvent(new Event('input'));
  await vi.advanceTimersByTimeAsync(5000);
  await settle();
  expect(document.body.textContent!.split(ru.lock.loading)).toHaveLength(2);
  expect(document.querySelectorAll('[data-testid="lock-reload"]')).toHaveLength(1);
  $('lock-cancel')!.click();
  await settle();

  // The start is over with the first answer, whatever it is.
  expect(endOpening).not.toHaveBeenCalled();
  arrive();
  await settle();
  expect(endOpening).toHaveBeenCalled();
  expect($('lock-reload')).toBeNull();
  expect(document.body.textContent).not.toContain(ru.lock.loading);
});

it('speaks of the lock alone when that is what could not be read', async () => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  await open();
  await vi.advanceTimersByTimeAsync(10_000);
  await settle();
  expect($('lock-reload')).not.toBeNull();
  device.answers = Promise.reject(new DOMException('Lost', 'UnknownError'));
  device.answers.catch(() => undefined);
  await privacy.resume();
  await settle();
  expect(privacy.failed.value).toBe(true);
  expect(document.body.textContent).toContain(ru.privacyUnavailable.title);
  expect(document.body.textContent).not.toContain(ru.lock.loading);
  expect($('lock-reload')).toBeNull();
});

it('does not say that a code is loading once it has failed to', async () => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  await open();
  await vi.advanceTimersByTimeAsync(10_000);
  refuse(new TypeError('Failed to fetch'));
  await settle();
  expect(document.body.textContent).toContain(ru.lock.unavailable);
  expect(document.body.textContent).not.toContain(ru.lock.loading);
  expect($('lock-retry')).not.toBeNull();
});
