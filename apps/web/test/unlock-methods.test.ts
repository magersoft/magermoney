import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createApp, ref, type App } from 'vue';
import { flushPromises } from '@vue/test-utils';
import { err, ok, type Result } from 'neverthrow';
import type { PinResetError, PinResetState } from '../src/modules/auth';
import type { Privacy, PrivacyRecord } from '../src/shared/privacy';
import { privacyDevice } from './fixtures/privacy-tab';
import { testBinding } from './fixtures/privacy';
import ru from '../src/locales/ru.json';
import en from '../src/locales/en.json';

/**
 * TASK-121: the ways to open the closed screen, inside the real `LockScreen`.
 * The privacy state is real. The PIN module answers what a test tells it to:
 * its own rules are in `device-lock.test.ts` and `passkey.test.ts`.
 */

type Answer = Result<void, unknown>;
const lock = vi.hoisted(() => ({
  supported: vi.fn(() => true),
  unlock: vi.fn(),
  remaining: vi.fn(),
  passkeys: vi.fn(),
}));
const keys = { supported: vi.fn(async () => true), unlock: vi.fn() };
vi.mock('../src/modules/device-lock/index.js', () => ({ createDeviceLock: () => lock }));
/** The file of the PIN module, held on its way for as long as a test wants. */
const file = vi.hoisted(() => ({ arrives: undefined as Promise<void> | undefined }));
vi.mock('../src/shared/layout/lazy-component.js', async (actual) => {
  const real = await actual<typeof import('../src/shared/layout/lazy-component.js')>();
  const retryingImport: typeof real.retryingImport = (importer, name) => {
    const load = real.retryingImport(importer, name);
    return async () => {
      await file.arrives;
      return load();
    };
  };
  return { ...real, retryingImport };
});

const { default: LockScreen } = await import('../src/app/LockScreen.vue');
const { default: UnlockMethods } = await import('../src/app/UnlockMethods.vue');
const { UNLOCK_METHODS_KEY } = await import('../src/app/lock-gate.js');
const { i18n } = await import('../src/app/i18n.js');
const { PIN_RESET_KEY } = await import('../src/modules/auth/index.js');
const { PRIVACY_KEY } = await import('../src/shared/privacy');
const { pageReloader } = await import('../src/shared/layout/route-fallback');

const OWNER = '99999999-9999-4999-8999-999999999999';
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
const reset = {
  state: ref<PinResetState>(null),
  start: vi.fn<() => Promise<Result<void, PinResetError>>>(),
  cancel: vi.fn(),
  retry: vi.fn(),
  dismiss: vi.fn(),
};

const $ = <T extends HTMLElement = HTMLElement>(id: string) =>
  document.querySelector<T>(`[data-testid="${id}"]`);
const pin = () => document.querySelector<HTMLInputElement>('[data-slot="pin-field"] input');
const said = () =>
  [...document.querySelectorAll('[role="alert"]')].map((p) => p.textContent?.trim()).join(' ');
const page = () => document.body.textContent!.replace(/\s+/g, ' ');
const settle = async () => {
  for (let i = 0; i < 5; i++) await flushPromises();
};
const press = async (id: string) => {
  $(id)!.click();
  await settle();
};
async function type(digits: string) {
  pin()!.value = digits;
  pin()!.dispatchEvent(new Event('input'));
  await settle();
}
/** What the module does on a right answer: the grant is `privacy`'s own. */
const opens = async (): Promise<Answer> =>
  (await privacy.unlock(async () => true)) ? ok(undefined) : err('stale');

async function open({ key = false, read = true } = {}) {
  store.rows.set(OWNER, {
    version: 1,
    owner: OWNER,
    hidden: false,
    hideGeneration: 0,
    revision: 1,
    binding: { ...testBinding(), ...(key && { passkey }) },
  } satisfies PrivacyRecord);
  privacy = await store.tab(OWNER, { read });
  app = createApp(LockScreen).use(i18n);
  app.provide(PRIVACY_KEY, privacy as never);
  app.provide(PIN_RESET_KEY, reset as never);
  app.provide(UNLOCK_METHODS_KEY, UnlockMethods);
  const host = document.createElement('div');
  document.body.append(host);
  app.mount(host);
  await settle();
}

beforeEach(() => {
  i18n.global.locale.value = 'ru';
  store = privacyDevice();
  lock.supported.mockReset().mockReturnValue(true);
  lock.unlock.mockReset().mockImplementation(opens);
  lock.remaining.mockReset().mockResolvedValue(ok(0));
  lock.passkeys.mockReset().mockResolvedValue(keys);
  keys.supported.mockReset().mockResolvedValue(true);
  keys.unlock.mockReset().mockImplementation(opens);
  reset.state.value = null;
  reset.start.mockReset().mockResolvedValue(ok(undefined));
  reset.cancel.mockReset().mockResolvedValue(ok(undefined));
  reset.retry.mockReset();
});
afterEach(() => {
  file.arrives = undefined;
  app?.unmount();
  app = undefined;
  document.body.innerHTML = '';
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('opening with a PIN', () => {
  it('sends the sixth digit by itself and opens', async () => {
    await open();
    expect($('lock-passkey')).toBeNull();
    await type('13579');
    expect(lock.unlock).not.toHaveBeenCalled();
    await type('135790');
    expect(lock.unlock).toHaveBeenCalledExactlyOnceWith('135790');
    expect(privacy.locked.value).toBe(false);
  });

  it('says a wrong PIN aloud, empties the field and keeps the cursor in it', async () => {
    lock.unlock.mockResolvedValue(err('wrong'));
    await open();
    pin()!.focus();
    await type('111111');
    expect(said()).toBe(ru.lock.wrong);
    expect(pin()!.value).toBe('');
    expect(pin()!.getAttribute('aria-invalid')).toBe('true');
    expect(document.activeElement).toBe(pin());
    expect(privacy.locked.value).toBe(true);
    // The next digit begins a new try, and the old answer is not about it.
    await type('2');
    expect(said()).toBe('');
  });

  it('asks for the PIN again when its check came to nothing and there is no other way in', async () => {
    lock.unlock.mockResolvedValue(err('stale'));
    await open();
    await type('135790');
    expect(said()).toBe(ru.lock.pinUnfinished);
    expect(pin()!.value).toBe('');
  });

  it('counts a pause down, holds only the PIN meanwhile and lets it go', async () => {
    lock.unlock.mockResolvedValue(err({ retryAfterMs: 30_000 }));
    await open({ key: true });
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval', 'performance', 'Date'] });
    await type('111111');
    expect(said()).toBe('Слишком много ошибок. Ввести PIN можно через 30 секунд.');
    expect(page()).toContain('через 0:30.');
    expect(page()).toContain(ru.lock.pausedOther);
    expect(pin()!.getAttribute('aria-disabled')).toBe('true');
    expect($<HTMLButtonElement>('lock-passkey')!.disabled).toBe(false);
    expect($('lock-forgot')).not.toBeNull();
    lock.remaining.mockImplementation(async () => ok(9_000));
    await vi.advanceTimersByTimeAsync(21_000);
    expect(page()).toMatch(/через 0:0[89]\./);
    lock.remaining.mockImplementation(async () => ok(0));
    await vi.advanceTimersByTimeAsync(9_000);
    await settle();
    expect(pin()!.getAttribute('aria-disabled')).toBeNull();
    expect(document.querySelector('[role="status"]')?.textContent).toContain(ru.lock.pauseOver);
    await type('222222');
    expect(lock.unlock).toHaveBeenCalledTimes(2);
  });

  it('finds a pause begun in another tab when it opens and when the person comes back', async () => {
    lock.remaining.mockResolvedValue(ok(12_000));
    await open();
    expect(page()).toContain('через 0:12.');
    expect(page()).toContain(ru.lock.pausedForgot);
    // Another tab opened with a passkey meanwhile, which ends the pause for all.
    lock.remaining.mockResolvedValue(ok(0));
    window.dispatchEvent(new Event('focus'));
    await settle();
    expect(page()).not.toContain('через 0:');
    lock.remaining.mockResolvedValue(ok(30_000));
    document.dispatchEvent(new Event('visibilitychange'));
    await settle();
    expect(page()).toContain('через 0:30.');
  });

  it('does not let an old look at the pause undo a new one', async () => {
    let late!: (left: unknown) => void;
    await open();
    lock.remaining.mockReturnValue(new Promise((resolve) => (late = resolve)));
    window.dispatchEvent(new Event('focus'));
    lock.unlock.mockResolvedValue(err({ retryAfterMs: 30_000 }));
    await type('111111');
    late(ok(0));
    await settle();
    expect(pin()!.getAttribute('aria-disabled')).toBe('true');
  });

  it('tells a browser without the cryptography from a device that does not answer', async () => {
    lock.unlock.mockResolvedValue(err('unavailable'));
    await open();
    await type('135790');
    expect(said()).toBe(ru.lock.storage);
    app!.unmount();
    document.body.innerHTML = '';

    lock.supported.mockReturnValue(false);
    await open();
    expect(page()).toContain(ru.lock.noCrypto);
    expect(pin()).toBeNull();
    expect($('lock-forgot')).not.toBeNull();
  });
});

describe('opening with the device’s own check', () => {
  it('is offered first and asked for by the press itself, never by the screen', async () => {
    await open({ key: true });
    const button = $('lock-passkey')!;
    expect(button.compareDocumentPosition(pin()!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(button.textContent).toContain(ru.lock.openBy.other);
    expect(keys.unlock).not.toHaveBeenCalled();
    // Safari gives the question to a press only: nothing may be awaited before it.
    button.click();
    expect(keys.unlock).toHaveBeenCalledOnce();
    await settle();
    expect(privacy.locked.value).toBe(false);
  });

  it.each([
    ['cancelled', 'unfinished'],
    ['missing', 'keyGone'],
    ['unsupported', 'keyUnsupported'],
    ['provider-unavailable', 'unfinished'],
    ['rejected', 'keyRejected'],
    ['unavailable', 'storage'],
  ] as const)('after %s it stays closed and names what can be done', async (reason, text) => {
    keys.unlock.mockResolvedValue(err(reason));
    await open({ key: true });
    await press('lock-passkey');
    expect(said()).toBe(ru.lock[text]);
    // Going to the background looks the same as a refusal, so nobody is told they did it.
    expect(said()).not.toMatch(/вы отмен|отменили/i);
    expect(privacy.locked.value).toBe(true);
    expect(pin()).not.toBeNull();
  });

  it('says that a check nobody called off came to nothing', async () => {
    keys.unlock.mockResolvedValue(err('stale'));
    await open({ key: true });
    await press('lock-passkey');
    expect(said()).toBe(ru.lock.unfinished);
  });

  it('leaves the PIN alone when the device has no check of its own to offer', async () => {
    keys.supported.mockResolvedValue(false);
    await open({ key: true });
    expect($('lock-passkey')).toBeNull();
    expect(page()).toContain(ru.lock.keyUnsupported);
    expect(page()).toContain(ru.lock.enterPin);
  });

  it('tries again when its code did not load', async () => {
    lock.passkeys.mockRejectedValue(new TypeError('Failed to fetch'));
    await open({ key: true });
    await press('lock-passkey');
    expect(said()).toBe(ru.lock.keyNotLoaded);
    lock.passkeys.mockResolvedValue(keys);
    await press('lock-passkey');
    expect(privacy.locked.value).toBe(false);
  });

  describe('pressed before its check has loaded', () => {
    let arrive!: () => void;
    const fresh = (isActive: boolean) =>
      Object.defineProperty(navigator, 'userActivation', {
        configurable: true,
        value: { isActive },
      });
    beforeEach(() => {
      file.arrives = new Promise((resolve) => (arrive = resolve));
    });
    afterEach(() => void Reflect.deleteProperty(navigator, 'userActivation'));

    it('remembers the press and asks once the check is there', async () => {
      await open({ key: true });
      await press('lock-passkey');
      expect(page()).toContain(ru.lock.checking);
      fresh(true);
      arrive();
      await settle();
      expect(keys.unlock).toHaveBeenCalledOnce();
      expect(privacy.locked.value).toBe(false);
    });

    it('asks for another press when that one is too old for a question', async () => {
      await open({ key: true });
      await press('lock-passkey');
      // Safari answers only a press, and one that waited this long no longer counts.
      fresh(false);
      arrive();
      await settle();
      expect(keys.unlock).not.toHaveBeenCalled();
      expect(said()).toBe(ru.lock.keyReady);
      await press('lock-passkey');
      expect(keys.unlock).toHaveBeenCalledOnce();
      expect(privacy.locked.value).toBe(false);
    });

    it('gives the focus back to the button it asks to press again, and takes it from nobody', async () => {
      await open({ key: true });
      const ask = async () => {
        await press('lock-passkey');
        // Gone with the wait, as the focus of a button that is switched off is in a browser.
        $('lock-cancel')!.focus();
        fresh(false);
      };
      await ask();
      arrive();
      await settle();
      expect(said()).toBe(ru.lock.keyReady);
      expect(document.activeElement).toBe($('lock-passkey'));

      app!.unmount();
      document.body.innerHTML = '';
      file.arrives = new Promise((resolve) => (arrive = resolve));
      await open({ key: true });
      await ask();
      pin()!.focus();
      arrive();
      await settle();
      expect(said()).toBe(ru.lock.keyReady);
      expect(document.activeElement).toBe(pin());
    });

    it('asks nothing when it was called off, or the PIN has taken over', async () => {
      await open({ key: true });
      await press('lock-passkey');
      await press('lock-cancel');
      await press('lock-passkey');
      await type('135790');
      arrive();
      await settle();
      expect(keys.unlock).not.toHaveBeenCalled();
      expect(lock.unlock).toHaveBeenCalledExactlyOnceWith('135790');
      expect(privacy.locked.value).toBe(false);
    });

    it('says once that the check did not load', async () => {
      file.arrives = Promise.reject(new TypeError('Failed to fetch'));
      await open({ key: true });
      await press('lock-passkey');
      expect(said()).toBe(ru.lock.reloadHelps);
      expect(page()).not.toContain(ru.lock.checking);
    });
  });

  it('says that the wait for its code came to nothing when the lock has shut again', async () => {
    lock.passkeys.mockReturnValue(new Promise(() => undefined));
    await open({ key: true });
    await press('lock-passkey');
    privacy.background();
    await settle();
    expect($('lock-cancel')).toBeNull();
    expect(said()).toBe(ru.lock.unfinished);
  });

  it('does not let the wait for its code end the PIN check that took over', async () => {
    lock.passkeys.mockReturnValue(new Promise(() => undefined));
    lock.unlock.mockImplementation(async () => {
      await privacy.unlock(async () => false);
      return err('wrong');
    });
    await open({ key: true });
    await press('lock-passkey');
    await type('111111');
    expect(said()).toBe(ru.lock.wrong);
  });

  it('lets the PIN take over from a question nobody answers', async () => {
    let late!: (answer: Answer) => void;
    keys.unlock.mockReturnValue(new Promise((resolve) => (late = resolve)));
    await open({ key: true });
    await press('lock-passkey');
    expect($('lock-cancel')).not.toBeNull();
    lock.unlock.mockResolvedValue(err('wrong'));
    await type('111111');
    expect(said()).toBe(ru.lock.wrong);
    late(err('rejected'));
    await settle();
    expect(said()).toBe(ru.lock.wrong);
  });
});

describe('a PIN typed before its check has loaded', () => {
  it('says that the check is on, and opens by itself once the file is there', async () => {
    let arrive!: () => void;
    file.arrives = new Promise((resolve) => (arrive = resolve));
    await open();
    await type('135790');
    expect(lock.unlock).not.toHaveBeenCalled();
    expect(page()).toContain(ru.lock.checking);
    expect(pin()!.getAttribute('aria-disabled')).toBe('true');
    // The file is usually here in a moment, and a reload would cost the draft.
    expect($('lock-reload')).toBeNull();

    arrive();
    await settle();
    expect(lock.unlock).toHaveBeenCalledExactlyOnceWith('135790');
    expect(privacy.locked.value).toBe(false);
  });

  it('opens nothing when the file comes after the check was called off', async () => {
    let arrive!: () => void;
    file.arrives = new Promise((resolve) => (arrive = resolve));
    await open();
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    pin()!.value = '135790';
    pin()!.dispatchEvent(new Event('input'));
    await vi.advanceTimersByTimeAsync(5_000);
    vi.useRealTimers();
    // The device is not to blame, and a second try would wait for the same file.
    expect(page()).toContain(ru.lock.loading);
    expect(page()).not.toContain(ru.lock.slow);
    // An answer that got lost never comes, and an installed app has no reload button of its own.
    const reload = vi.spyOn(pageReloader, 'reload').mockImplementation(() => undefined);
    await press('lock-reload');
    expect(reload).toHaveBeenCalledOnce();
    await press('lock-cancel');
    expect($('lock-reload')).toBeNull();
    expect(pin()!.value).toBe('');

    arrive();
    await settle();
    expect(lock.unlock).not.toHaveBeenCalled();
    expect(privacy.locked.value).toBe(true);
    await type('135790');
    expect(privacy.locked.value).toBe(false);
  });

  it('gives the field back when the file does not come, and asks for it with the next PIN', async () => {
    file.arrives = Promise.reject(new TypeError('Failed to fetch'));
    await open();
    await type('135790');
    expect(said()).toBe(ru.lock.reloadHelps);
    expect(page()).not.toContain(ru.lock.checking);
    expect(pin()!.value).toBe('');

    file.arrives = undefined;
    await type('135790');
    expect(said()).toBe('');
    expect(privacy.locked.value).toBe(false);
  });

  it('offers one reload, not two, when the file failed twice and then hangs', async () => {
    file.arrives = Promise.reject(new TypeError('Failed to fetch'));
    await open();
    await type('135790');
    expect(said()).toBe(ru.lock.reloadHelps);
    file.arrives = new Promise(() => undefined);
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    pin()!.value = '135790';
    pin()!.dispatchEvent(new Event('input'));
    await vi.advanceTimersByTimeAsync(5_000);
    vi.useRealTimers();
    expect(page()).toContain(ru.lock.loading);
    expect(document.querySelectorAll('[data-testid="lock-reload"]')).toHaveLength(1);
  });
});

describe('a device that does not answer', () => {
  it('can be left waiting: the field comes back, and the late answer opens nothing', async () => {
    const waiting: ((yes: boolean) => void)[] = [];
    lock.unlock.mockImplementation(async () =>
      (await privacy.unlock(() => new Promise<boolean>((resolve) => waiting.push(resolve))))
        ? ok(undefined)
        : err('stale'),
    );
    await open();
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    pin()!.value = '135790';
    pin()!.dispatchEvent(new Event('input'));
    await vi.advanceTimersByTimeAsync(5_000);
    vi.useRealTimers();
    expect(page()).toContain(ru.lock.slow);
    // The code is here, so a new page has nothing to bring.
    expect($('lock-reload')).toBeNull();
    expect(pin()!.getAttribute('aria-disabled')).toBe('true');
    await press('lock-cancel');
    expect(page()).not.toContain(ru.lock.slow);
    expect(pin()!.value).toBe('');
    expect(pin()!.getAttribute('aria-disabled')).toBeNull();
    // The button that had the focus is gone, and the focus is not lost with it.
    expect(document.activeElement).not.toBe(document.body);

    lock.unlock.mockResolvedValueOnce(err('wrong'));
    await type('111111');
    waiting[0]!(true);
    await settle();
    expect(privacy.locked.value).toBe(true);
    expect(said()).toBe(ru.lock.wrong);
  });
});

describe('a lock that cannot be read', () => {
  it('offers to read it again and the way out, whatever the check answered', async () => {
    await open({ key: true });
    const whole = store.rows.get(OWNER);
    keys.unlock.mockImplementation(async () => {
      store.rows.set(OWNER, { version: 1, owner: OWNER, binding: 'broken' });
      await privacy.resume();
      return err('cancelled');
    });
    await press('lock-passkey');
    expect(privacy.failed.value).toBe(true);
    expect(page()).toContain(ru.privacyUnavailable.title);
    expect(page()).not.toContain(ru.lock.unfinished);
    expect(pin()).toBeNull();
    expect($('lock-passkey')).toBeNull();
    const retry = $('lock-retry')!;
    const recover = $('lock-forgot')!;
    expect(recover.textContent).toContain(ru.lock.recover);
    expect(retry.compareDocumentPosition(recover) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    recover.click();
    await settle();
    expect(document.querySelector('[role="alertdialog"]')).not.toBeNull();

    // Read again after all, it asks anew and has nothing old to say.
    store.rows.set(OWNER, whole);
    await privacy.resume();
    await settle();
    expect(privacy.failed.value).toBe(false);
    expect($('lock-passkey')).not.toBeNull();
    expect(page()).not.toContain(ru.lock.unfinished);
  });
});

it('takes the focus to the news when the field goes with a lock found damaged', async () => {
  await open();
  const whole = store.rows.get(OWNER);
  lock.unlock.mockImplementation(async () => {
    store.rows.set(OWNER, { version: 1, owner: OWNER, binding: 'broken' });
    await privacy.resume();
    return err('unavailable');
  });
  pin()!.focus();
  await type('135790');
  expect(pin()).toBeNull();
  const heading = () => document.querySelector('h1');
  expect(heading()!.textContent).toContain(ru.privacyUnavailable.title);
  expect(document.activeElement).toBe(heading());

  // And back: the button that read it again goes too.
  store.rows.set(OWNER, whole);
  $('lock-retry')!.focus();
  await press('lock-retry');
  expect($('lock-retry')).toBeNull();
  expect(document.activeElement).not.toBe(document.body);
});

describe('a forgotten PIN', () => {
  const dialog = () => document.querySelector('[role="alertdialog"]');

  it('warns before leaving and starts only then', async () => {
    await open();
    await press('lock-forgot');
    expect(dialog()?.getAttribute('aria-modal')).toBe('true');
    expect(dialog()!.textContent).toContain(ru.pinReset.drafts);
    expect(dialog()!.textContent).toContain(ru.pinReset.queue);
    // The closed screen does not say whether anything is behind it.
    expect(dialog()!.textContent).not.toMatch(/\d/);
    expect(reset.start).not.toHaveBeenCalled();
    await press('reset-stay');
    expect(dialog()).toBeNull();
    expect(reset.start).not.toHaveBeenCalled();
    await press('lock-forgot');
    await press('reset-start');
    expect(reset.start).toHaveBeenCalledOnce();
  });

  it.each(['offline', 'later', 'unreadable', 'unavailable', 'stale'] as const)(
    'explains %s and lets the person try again',
    async (reason) => {
      reset.start.mockResolvedValue(err(reason));
      await open();
      await press('lock-forgot');
      await press('reset-start');
      expect(dialog()!.textContent).toContain(ru.pinReset[reason]);
      expect($<HTMLButtonElement>('reset-start')!.disabled).toBe(false);
    },
  );

  it('can be called off while it waits, and the answer that follows is not shown', async () => {
    let late!: (answer: Result<void, PinResetError>) => void;
    reset.start.mockReturnValue(new Promise((resolve) => (late = resolve)));
    await open();
    await press('lock-forgot');
    await press('reset-start');
    expect(dialog()!.textContent).toContain(ru.pinReset.starting);
    await press('reset-stay');
    expect(reset.cancel).toHaveBeenCalledExactlyOnceWith();
    expect(dialog()).toBeNull();
    late(err('stale'));
    await settle();
    await press('lock-forgot');
    expect(dialog()!.textContent).not.toContain(ru.pinReset.stale);
  });

  it('does not take the answer of the first try for the answer of the second', async () => {
    const late: ((answer: Result<void, PinResetError>) => void)[] = [];
    reset.start.mockImplementation(() => new Promise((resolve) => late.push(resolve)));
    await open();
    await press('lock-forgot');
    await press('reset-start');
    await press('reset-stay');
    await press('lock-forgot');
    await press('reset-start');
    late[0]!(err('stale'));
    await settle();
    expect(dialog()!.textContent).toContain(ru.pinReset.starting);
    expect(dialog()!.textContent).not.toContain(ru.pinReset.stale);
    late[1]!(err('offline'));
    await settle();
    expect(dialog()!.textContent).toContain(ru.pinReset.offline);
  });

  it('says so when it is too late to stay', async () => {
    reset.start.mockReturnValue(new Promise(() => {}));
    reset.cancel.mockResolvedValue(err('leaving'));
    await open();
    await press('lock-forgot');
    await press('reset-start');
    await press('reset-stay');
    expect(dialog()!.textContent).toContain(ru.pinReset.leaving);
  });

  it('is called off by the screen opening some other way, and not by leaving for sign-in', async () => {
    reset.start.mockReturnValue(new Promise(() => {}));
    await open();
    await press('lock-forgot');
    await press('reset-start');
    await privacy.setSession(null);
    app!.unmount();
    app = undefined;
    expect(reset.cancel).not.toHaveBeenCalled();
    document.body.innerHTML = '';

    await open();
    await press('lock-forgot');
    await press('reset-start');
    await privacy.unlock(async () => true);
    expect(reset.cancel).toHaveBeenCalledOnce();
  });
});

describe('back from signing in', () => {
  it.each([
    ['unavailable', 'notRemoved', 'retry'],
    ['unreadable', 'notRead', 'retry'],
    ['expired', 'expired', 'again'],
    ['rejected', 'rejected', undefined],
  ] as const)(
    '%s: says what happened to the PIN and what to press',
    async (state, text, action) => {
      reset.state.value = state;
      await open();
      expect(said()).toContain(ru.pinReset[text]);
      if (!action) return expect($('reset-again')).toBeNull();
      await press('reset-again');
      if (action === 'retry') expect(reset.retry).toHaveBeenCalledOnce();
      else expect(document.querySelector('[role="alertdialog"]')).not.toBeNull();
    },
  );

  it('waits for the PIN to come off, and offers a reload when the device stalls', async () => {
    const reload = vi.spyOn(pageReloader, 'reload').mockImplementation(() => undefined);
    reset.state.value = 'working';
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const opening = open();
    await vi.advanceTimersByTimeAsync(10);
    await opening;
    expect(page()).toContain(ru.pinReset.working);
    expect(pin()).toBeNull();
    await vi.advanceTimersByTimeAsync(5_000);
    expect(page()).toContain(ru.pinReset.workingSlow);
    vi.useRealTimers();
    await press('reset-again');
    expect(reload).toHaveBeenCalledOnce();
  });
});

it('speaks English', async () => {
  i18n.global.locale.value = 'en';
  lock.unlock.mockResolvedValue(err({ retryAfterMs: 1000 }));
  await open({ key: true });
  await type('111111');
  expect(page()).toContain(en.lock.openBy.other);
  expect(said()).toBe('Too many mistakes. You can enter the PIN in 1 second.');
});
