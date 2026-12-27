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
const question = vi.hoisted(() => vi.fn(async () => undefined));
vi.mock('../src/modules/device-lock/infrastructure/webauthn.js', async (actual) => ({
  ...(await actual<object>()),
  available: () => true,
  supported: async () => true,
  assertPasskey: question,
}));

const { default: LockScreen } = await import('../src/app/LockScreen.vue');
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

const $ = <T extends HTMLElement = HTMLElement>(id: string) =>
  document.querySelector<T>(`[data-testid="${id}"]`);
const field = () => document.querySelector<HTMLInputElement>('[data-slot="pin-field"] input');
/** The cryptography answers in a task of its own, so the promises alone are not enough. */
const settle = async () => {
  for (let i = 0; i < 12; i++) {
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
  held.arrives = new Promise((resolve) => (arrive = resolve));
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
      expect(field()!.value).toBe(PIN);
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
  vi.spyOn(privacyStorage, 'get').mockImplementation(store.storage.get);
  vi.spyOn(privacyStorage, 'update').mockImplementation(store.storage.update);
  const derive = crypto.subtle.deriveBits.bind(crypto.subtle);
  vi.spyOn(crypto.subtle, 'deriveBits').mockImplementation((params, key, length) =>
    derive({ ...(params as Pbkdf2Params), iterations: 1 }, key, length),
  );
  question.mockClear();
  await enrolled(A, PIN);
});
afterEach(() => {
  held.arrives = undefined;
  app?.unmount();
  app = undefined;
  document.body.innerHTML = '';
  vi.useRealTimers();
  vi.restoreAllMocks();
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
