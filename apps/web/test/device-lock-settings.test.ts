import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createApp, defineComponent, h, KeepAlive, type App } from 'vue';
import { flushPromises } from '@vue/test-utils';
import type { Privacy, PrivacyRecord, PrivacyStorage } from '../src/shared/privacy';
import { privacyDevice } from './fixtures/privacy-tab';
import ru from '../src/locales/ru.json';
import settings from '../src/locales/lock-settings.ru.json';

/**
 * TASK-121: the lock's settings with the real PIN module and the real privacy
 * state, standing behind the lock the way `App.vue` puts them there. Only the
 * device is made up: its storage, and the key that would ask for a face.
 */
const key = vi.hoisted(() => ({ supported: vi.fn(), register: vi.fn(), assertPasskey: vi.fn() }));
vi.mock('../src/modules/device-lock/infrastructure/webauthn.js', async (original) => ({
  ...(await original<object>()),
  ...key,
  available: () => true,
}));

const { default: DeviceLockPage } =
  await import('../src/modules/device-lock/ui/DeviceLockPage.vue');
const { createDeviceLock } = await import('../src/modules/device-lock');
const { ProviderError } = await import('../src/modules/device-lock/infrastructure/webauthn');
const { i18n } = await import('../src/app/i18n.js');
const { PRIVACY_KEY, privacyStorage } = await import('../src/shared/privacy');

const OWNER = '99999999-9999-4999-8999-999999999999';
const PIN = '135790';
const NEXT = '246801';
const passkey = {
  id: 'AAAA',
  handle: 'A'.repeat(43),
  publicKey: 'A'.repeat(122),
  rpId: 'localhost',
  algorithm: -7 as const,
};
const copy = { ...ru.lockSettings, ...settings.lockSettings };

const device = {} as PrivacyStorage;
let intact: PrivacyStorage;
let app: App | undefined;
let store: ReturnType<typeof privacyDevice>;
let privacy: Privacy;

const $ = <T extends HTMLElement = HTMLElement>(id: string) =>
  document.querySelector<T>(`[data-testid="${id}"]`);
const fields = () => [
  ...document.querySelectorAll<HTMLInputElement>('[data-slot="pin-field"] input'),
];
const page = () => document.body.textContent!.replace(/\s+/g, ' ');
const said = () =>
  [...document.querySelectorAll('[role="alert"]')].map((p) => p.textContent?.trim()).join(' ');
const record = () => store.rows.get(OWNER) as PrivacyRecord | undefined;
/** Real key derivation runs on a thread of its own and takes as long as the machine is busy. */
const deriving = new Set<Promise<unknown>>();
function watched<T>(work: Promise<T>): Promise<T> {
  const done = () => void deriving.delete(work);
  deriving.add(work);
  work.then(done, done);
  return work;
}
const settle = async () => {
  for (let i = 0; i < 12; i++) {
    await flushPromises();
    await Promise.allSettled(deriving);
    await new Promise((done) => setImmediate(done));
  }
};
async function type(field: number, digits: string) {
  const input = fields()[field]!;
  input.value = digits;
  input.dispatchEvent(new Event('input'));
  await settle();
}
const press = async (id: string) => {
  $(id)!.click();
  await settle();
};
const openRow = async (name: 'device' | 'change' | 'off') => {
  $(`lock-row-${name}`)!.querySelector('button')!.click();
  await settle();
};
const unlock = async (pin: string) => {
  const answer = await createDeviceLock(privacy).unlock(pin);
  await settle();
  return answer.isOk();
};

/** The device stops answering. `release` lets every answer out at once, late. */
function hang() {
  const answers: (() => void)[] = [];
  const { get, update } = device;
  device.get = (owner) =>
    new Promise((resolve, reject) => answers.push(() => void get(owner).then(resolve, reject)));
  return {
    release: async () => {
      Object.assign(device, { get, update });
      answers.forEach((answer) => answer());
      await settle();
    },
  };
}

/** The state and the PIN module read one device, and a test may break it for both. */
const tab = () => store.tab(OWNER);

async function open({ pin = false, withKey = false } = {}) {
  privacy = await tab();
  if (pin) {
    await createDeviceLock(privacy).enroll(PIN, PIN);
    if (withKey) {
      const row = record()!;
      store.rows.set(OWNER, { ...row, revision: 2, binding: { ...row.binding!, passkey } });
      await privacy.resume();
    }
    expect(await unlock(PIN)).toBe(true);
  }
  app = createApp(
    defineComponent(
      () => () => h(KeepAlive, () => (privacy.closed.value ? undefined : h(DeviceLockPage))),
    ),
  ).use(i18n);
  app.provide(PRIVACY_KEY, privacy as never);
  const host = document.createElement('div');
  document.body.append(host);
  app.mount(host);
  await settle();
}

beforeEach(() => {
  i18n.global.locale.value = 'ru';
  store = privacyDevice();
  const { get, update } = store.storage;
  Object.assign(device, { get, update });
  store.storage.get = (owner) => device.get(owner);
  store.storage.update = (owner, change) => device.update(owner, change);
  intact = { get, update };
  vi.spyOn(privacyStorage, 'get').mockImplementation((owner) => device.get(owner));
  vi.spyOn(privacyStorage, 'update').mockImplementation((owner, to) => device.update(owner, to));
  key.supported.mockReset().mockResolvedValue(true);
  key.register.mockReset().mockResolvedValue(passkey);
  key.assertPasskey.mockReset().mockResolvedValue(undefined);
  const derive = crypto.subtle.deriveBits.bind(crypto.subtle);
  vi.spyOn(crypto.subtle, 'deriveBits').mockImplementation((params, from, length) =>
    watched(derive({ ...(params as Pbkdf2Params), iterations: 1 }, from, length)),
  );
  const imported = crypto.subtle.importKey.bind(crypto.subtle) as (
    ...args: unknown[]
  ) => Promise<CryptoKey>;
  vi.spyOn(crypto.subtle, 'importKey').mockImplementation((...args: unknown[]) =>
    watched(imported(...args)),
  );
});
afterEach(() => {
  app?.unmount();
  app = undefined;
  document.body.innerHTML = '';
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('turning the PIN on', () => {
  it('says what the lock does not do before anything is typed', async () => {
    await open();
    const form = document.querySelector('form')!;
    const { lead, noCipher, forgot, reach, anyone, separate, when, more } = copy.about;
    const text = page();
    for (const line of [lead, noCipher, forgot, more]) {
      expect(text).toContain(line);
      expect(text.indexOf(line)).toBeLessThan(text.indexOf(copy.newPin));
    }
    expect(form.textContent).toContain(copy.enableNote);
    // The rest is one press away, on a control the keyboard and a reader know.
    const rest = document.querySelector('details')!;
    expect(rest.open).toBe(false);
    expect(rest.querySelector('summary')!.textContent!.trim()).toBe(more);
    for (const line of [when, reach, anyone, separate]) expect(rest.textContent).toContain(line);
    expect(rest.compareDocumentPosition(form)).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
  });

  it('gives the focus back to the PIN when a check is called off, and a late answer sets no PIN', async () => {
    await open();
    await type(0, PIN);
    await type(1, PIN);
    const { release } = hang();
    await press('lock-enable');
    $('lock-cancel')!.focus();
    await press('lock-cancel');
    expect(document.activeElement).toBe(fields()[0]);
    await release();
    expect(record()?.binding ?? null).toBeNull();
    expect(privacy.closed.value).toBe(false);
  });

  it('closes the screen, asks for the new PIN, and says it is on afterwards', async () => {
    await open();
    await type(0, PIN);
    expect(document.activeElement).toBe(fields()[1]);
    await type(1, PIN);
    await press('lock-enable');
    expect(privacy.locked.value).toBe(true);
    expect($('pin-setup')).toBeNull();
    expect(await unlock(PIN)).toBe(true);
    expect($('lock-notice')!.textContent).toContain(copy.done.enabled);
    expect(document.activeElement).toBe($('lock-notice'));
    expect($('lock-now')).not.toBeNull();
  });

  it('leads to the field that is wrong', async () => {
    await open();
    await type(0, '135');
    await press('lock-enable');
    expect(said()).toBe(copy.short);
    expect(document.activeElement).toBe(fields()[0]);
    await type(0, PIN);
    await type(1, NEXT);
    await press('lock-enable');
    expect(said()).toBe(copy.mismatch);
    expect(document.activeElement).toBe(fields()[1]);
    expect(record()?.binding ?? null).toBeNull();
  });

  it('offers no field in a browser that cannot check a PIN', async () => {
    vi.stubGlobal('crypto', {});
    await open();
    vi.unstubAllGlobals();
    expect(fields()).toHaveLength(0);
    expect(said()).toBe(copy.problem.noCrypto);
  });

  it('tells a storage that refuses from a browser that cannot', async () => {
    await open();
    await type(0, PIN);
    await type(1, PIN);
    device.update = async () => {
      throw new Error('quota');
    };
    await press('lock-enable');
    expect(said()).toBe(copy.problem.storage);
    expect(privacy.closed.value).toBe(false);
    expect(fields().map((f) => f.value)).toEqual([PIN, PIN]);
  });

  it('keeps what was typed while the device is read again, and never calls a failed read "off"', async () => {
    await open();
    await type(0, '135');
    let answer!: () => void;
    device.get = () => new Promise((resolve) => (answer = () => resolve(record())));
    const reading = privacy.resume();
    await flushPromises();
    expect(privacy.covered.value).toBe(true);
    expect(fields()[0]!.value).toBe('135');
    answer();
    await settle();
    answer();
    await reading;

    device.get = async () => {
      throw new Error('locked');
    };
    await privacy.resume();
    await settle();
    expect(said()).toContain(copy.problem.unread);
    expect(fields()[0]!.value).toBe('135');
    expect(page()).not.toContain(copy.status.off);
  });
});

describe('changing the PIN', () => {
  it('takes the current one, and the new one opens the screen', async () => {
    await open({ pin: true });
    await openRow('change');
    await type(0, PIN);
    await type(1, NEXT);
    await type(2, NEXT);
    await press('lock-change');
    expect(privacy.locked.value).toBe(true);
    expect(await unlock(PIN)).toBe(false);
    expect(await unlock(NEXT)).toBe(true);
    expect($('lock-notice')!.textContent).toContain(copy.done.changed);
    expect(document.activeElement).toBe($('lock-notice'));
  });

  it('says a wrong current PIN at its field and keeps the new one', async () => {
    await open({ pin: true });
    await openRow('change');
    await type(0, '000000');
    await type(1, NEXT);
    await type(2, NEXT);
    await press('lock-change');
    expect(said()).toBe(ru.lock.wrong);
    expect(document.activeElement).toBe(fields()[0]);
    expect(fields().map((f) => f.value)).toEqual(['', NEXT, NEXT]);
    expect(privacy.closed.value).toBe(false);
  });

  it('needs no PIN and no sign-in with the check of the device', async () => {
    await open({ pin: true, withKey: true });
    await openRow('change');
    await press('change-by');
    expect(fields()).toHaveLength(2);
    await type(0, NEXT);
    await type(1, NEXT);
    await press('lock-change');
    expect(key.assertPasskey).toHaveBeenCalledOnce();
    expect(await unlock(NEXT)).toBe(true);
  });

  it('warns that every tab will ask for the new PIN, beside the button that does it', async () => {
    await open({ pin: true });
    await openRow('change');
    const note = document.getElementById($('lock-change')!.getAttribute('aria-describedby')!);
    expect(note!.textContent!.trim()).toBe(copy.changeNote);
  });

  it.each([
    ['PIN', false],
    ['device', true],
  ])('gives the focus back when a check by %s is called off', async (_, withKey) => {
    await open({ pin: true, withKey });
    await openRow('change');
    if (withKey) {
      key.assertPasskey.mockReturnValue(new Promise(() => undefined));
      await press('change-by');
      await type(0, NEXT);
      await type(1, NEXT);
    } else {
      await type(0, PIN);
      await type(1, NEXT);
      await type(2, NEXT);
      hang();
    }
    await press('lock-change');
    $('lock-cancel')!.focus();
    await press('lock-cancel');
    expect(document.activeElement).toBe(fields()[0]);
    // The PIN that opens the screen does not wait in the page for the next try.
    if (!withKey) expect(fields().map((f) => f.value)).toEqual(['', NEXT, NEXT]);
  });

  it('changes nothing for a person who left the form while the check went on', async () => {
    await open({ pin: true });
    await openRow('change');
    await type(0, PIN);
    await type(1, NEXT);
    await type(2, NEXT);
    const { release } = hang();
    await press('lock-change');
    await openRow('change');
    expect($('lock-change')).toBeNull();
    await release();
    expect(privacy.closed.value).toBe(false);
    expect(record()!.revision).toBe(1);
    await privacy.lockNow();
    expect(await unlock(PIN)).toBe(true);
  });

  it('forgets the current PIN once another way to confirm is chosen', async () => {
    await open({ pin: true, withKey: true });
    await openRow('change');
    await type(0, PIN);
    await press('change-by');
    await press('change-by');
    expect(fields()[0]!.value).toBe('');
  });

  it('blames nobody for a check that did not end', async () => {
    key.assertPasskey.mockRejectedValue(new ProviderError('cancelled'));
    await open({ pin: true, withKey: true });
    await openRow('change');
    await press('change-by');
    await type(0, NEXT);
    await type(1, NEXT);
    await press('lock-change');
    expect(said()).toBe(copy.problem.unfinished);
    expect(said()).not.toMatch(/вы отмен/i);
  });
});

describe('the check of the device', () => {
  it('is added in three presses, one question each', async () => {
    await open({ pin: true });
    await openRow('device');
    await type(0, PIN);
    expect(key.register).not.toHaveBeenCalled();
    expect(document.activeElement).toBe($('key-create'));
    await press('key-create');
    expect(key.register).toHaveBeenCalledOnce();
    expect(key.assertPasskey).not.toHaveBeenCalled();
    expect(record()!.binding!.passkey).toBeUndefined();
    await press('key-try');
    expect(record()!.binding!.passkey).toEqual(passkey);
    expect(privacy.locked.value).toBe(true);
    expect(await unlock(PIN)).toBe(true);
    expect($('lock-notice')!.textContent).toContain(copy.done.keyAdded);
  });

  it('starts over from the PIN when a step does not end', async () => {
    key.register.mockRejectedValue(new ProviderError('cancelled'));
    await open({ pin: true });
    await openRow('device');
    await type(0, PIN);
    await press('key-create');
    expect(said()).toBe(copy.device.failed);
    expect(fields()).toHaveLength(1);
    expect(document.activeElement).toBe(fields()[0]);
  });

  it('is replaced, and is taken away with the PIN', async () => {
    await open({ pin: true, withKey: true });
    await openRow('device');
    // The system may have dropped the key, and a browser cannot tell that from a refusal.
    expect(page()).toContain(copy.device.replaceNote);
    await press('key-replace');
    expect(document.activeElement).toBe(fields()[0]);
    const other = { ...passkey, id: 'BBBB' };
    key.register.mockResolvedValue(other);
    await type(0, PIN);
    await press('key-create');
    expect(record()!.binding!.passkey).toEqual(passkey);
    await press('key-try');
    expect(record()!.binding!.passkey).toEqual(other);
    await unlock(PIN);

    await openRow('device');
    await press('key-remove');
    expect(document.activeElement).toBe(fields()[0]);
    await type(0, PIN);
    await press('lock-confirm');
    expect(record()!.binding!.passkey).toBeUndefined();
    await unlock(PIN);
    expect($('lock-notice')!.textContent).toContain(copy.done.keyRemoved);
  });

  it('is not offered where there is none, and the PIN goes on', async () => {
    key.supported.mockResolvedValue(false);
    await open({ pin: true });
    await openRow('device');
    expect(page()).toContain(copy.device.none);
    expect(fields()).toHaveLength(0);
  });

  it('does not take the answer of a step that was called off', async () => {
    let late!: (value: unknown) => void;
    key.register.mockReturnValue(new Promise((resolve) => (late = resolve)));
    await open({ pin: true });
    await openRow('device');
    await type(0, PIN);
    await press('key-create');
    await press('lock-cancel');
    expect(fields()).toHaveLength(1);
    // Begun again and already a step further when the first answer comes.
    await type(0, PIN);
    late(passkey);
    await settle();
    expect($('key-try')).toBeNull();
    expect($('key-create')).not.toBeNull();
    expect(said()).toBe('');
  });
});

describe('taking the lock off', () => {
  it('asks for the PIN, and says it is off', async () => {
    await open({ pin: true });
    await openRow('off');
    expect(page()).toContain(copy.offNote);
    await type(0, PIN);
    expect(record()!.binding).not.toBeNull();
    await press('lock-confirm');
    expect(record()!.binding).toBeNull();
    expect($('lock-notice')!.textContent).toContain(copy.done.off);
    expect(document.activeElement).toBe($('lock-notice'));
    expect($('pin-setup')).not.toBeNull();
  });

  it('counts the pause down and holds the button with the reason beside it', async () => {
    await open({ pin: true });
    await openRow('off');
    for (let i = 0; i < 5; i++) {
      await type(0, '000000');
      await press('lock-confirm');
    }
    expect(page()).toContain('0:30');
    expect($<HTMLButtonElement>('lock-confirm')!.disabled).toBe(true);
    expect(record()!.binding).not.toBeNull();
  });

  it('can be called off while the device is silent, and a late answer changes nothing', async () => {
    await open({ pin: true });
    await openRow('off');
    await type(0, PIN);
    const answers: (() => void)[] = [];
    const { get } = intact;
    device.get = (owner) =>
      new Promise((resolve) => answers.push(() => void get(owner).then(resolve)));
    await press('lock-confirm');
    expect($('lock-cancel')).not.toBeNull();
    await press('lock-cancel');
    expect($('lock-cancel')).toBeNull();
    device.get = get;
    await type(0, '000000');
    await press('lock-confirm');
    expect(said()).toBe(ru.lock.wrong);
    answers.forEach((answer) => answer());
    await settle();
    expect(record()!.binding).not.toBeNull();
    expect(said()).toBe(ru.lock.wrong);
    expect(privacy.closed.value).toBe(false);
  });

  it('puts a lock that cannot be read before the words of the check', async () => {
    await open({ pin: true });
    await openRow('off');
    await type(0, PIN);
    const whole = record();
    store.rows.set(OWNER, { broken: true });
    await press('lock-confirm');
    expect(privacy.closed.value).toBe(true);
    expect(privacy.failed.value).toBe(true);
    // Read again, it has nothing old to say about the check.
    store.rows.set(OWNER, whole);
    await privacy.resume();
    expect(await unlock(PIN)).toBe(true);
    expect($('lock-confirm')).not.toBeNull();
    expect(said()).toBe('');
  });
});

describe('closing the screen now', () => {
  it('closes this tab and the others', async () => {
    await open({ pin: true });
    const other = await tab();
    expect(
      await createDeviceLock(other)
        .unlock(PIN)
        .then((r) => r.isOk()),
    ).toBe(true);
    await press('lock-now');
    expect(privacy.closed.value).toBe(true);
    expect(other.locked.value).toBe(true);
  });

  it('says so when the device did not write it down', async () => {
    await open({ pin: true });
    device.update = async () => {
      throw new Error('quota');
    };
    await press('lock-now');
    expect(privacy.closed.value).toBe(true);
    device.update = intact.update;
    await privacy.resume();
    expect(await unlock(PIN)).toBe(true);
    expect($('lock-notice')!.textContent).toContain(copy.done.notEverywhere);
  });
});
