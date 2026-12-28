import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { flushPromises } from '@vue/test-utils';
import ru from '../src/locales/ru.json';
import { privacyDevice } from './fixtures/privacy-tab';

/** TASK-122: the PIN offered at the end of the first run, with the real lock behind it. */
const device = vi.hoisted(() => ({
  session: null as { access_token: string; user: { id: string; email: string } } | null,
}));
vi.mock('@/modules/auth/infrastructure/auth-client', () => ({
  createClient: () => ({
    auth: {
      getSession: async () => ({ data: { session: device.session }, error: null }),
      onAuthStateChange: () => ({ data: { subscription: { unsubscribe: () => undefined } } }),
    },
  }),
}));

const { A, at, fakeServer, openApp, press, sessionOf } = await import('./fixtures/first-run-app');
const { createDeviceLock } = await import('../src/modules/device-lock');
const { privacyStorage } = await import('../src/shared/privacy');

/* Key derivation takes its time on a busy machine. */
vi.setConfig({ testTimeout: 30_000 });
const PIN = '135790';
let server: ReturnType<typeof fakeServer>;
let store: ReturnType<typeof privacyDevice>;
let running: Awaited<ReturnType<typeof openApp>>;
const here = () => running.router.currentRoute.value.path;
/* The lock is a file of its own, and its key derivation is real work. */
const eventually = (check: () => void) => vi.waitFor(check, { timeout: 10_000 });
const fields = () => [
  ...document.querySelectorAll<HTMLInputElement>(
    '[data-testid="pin-setup"] [data-slot="pin-field"] input',
  ),
];
async function toTheEnd() {
  await press('step-next');
  for (let i = 0; i < 4; i++) await press('step-without');
  expect(here()).toBe('/start/ready');
}
async function openSetup() {
  await press('pin-offer-open');
  await eventually(() => expect(fields()).toHaveLength(2));
}
async function enable() {
  for (const field of fields()) {
    field.value = PIN;
    field.dispatchEvent(new Event('input'));
  }
  await flushPromises();
  at('lock-enable')!
    .closest('form')!
    .dispatchEvent(new Event('submit', { cancelable: true }));
  await eventually(() => expect(running.privacy.enabled.value).toBe(true));
}
const unlock = async () => {
  await eventually(() => expect(running.privacy.closed.value).toBe(true));
  expect((await createDeviceLock(running.privacy).unlock(PIN)).isOk()).toBe(true);
};

beforeEach(async () => {
  server = fakeServer();
  store = privacyDevice();
  // The state and the PIN module read one device.
  vi.spyOn(privacyStorage, 'get').mockImplementation((owner) => store.storage.get(owner));
  vi.spyOn(privacyStorage, 'update').mockImplementation((owner, to) =>
    store.storage.update(owner, to),
  );
  device.session = sessionOf(A);
  running = await openApp({ server, store });
  await eventually(() => expect(at('step-next')).not.toBeNull());
});
afterEach(async () => {
  await running.close();
  vi.restoreAllMocks();
});

describe('the PIN at the end of the first run', () => {
  it('is offered on the last step alone, and the way home does not wait for it', async () => {
    expect(at('pin-offer')).toBeNull();
    await toTheEnd();
    expect(at('pin-offer')!.textContent).toContain(ru.firstRun.pin.title);
    expect(at('pin-setup')).toBeNull();
    await press('first-run-finish');
    expect(here()).toBe('/');
    expect(running.privacy.enabled.value).toBe(false);
  });

  it('can be thought better of once its fields are open', async () => {
    await toTheEnd();
    await openSetup();
    expect(at('pin-offer')!.contains(document.activeElement)).toBe(true);
    await press('pin-offer-close');
    expect(at('pin-setup')).toBeNull();
    expect(document.activeElement).toBe(at('pin-offer-open'));
    expect(here()).toBe('/start/ready');
    await openSetup();
    await press('first-run-finish');
    expect(here()).toBe('/');
    expect(running.privacy.enabled.value).toBe(false);
  });

  it('closes the screen once it is on, and the same step says so when it opens', async () => {
    await toTheEnd();
    await openSetup();
    await enable();
    await eventually(() => expect(at('first-run')).toBeNull());
    await unlock();
    await eventually(() => expect(at('pin-offer-done')).not.toBeNull());
    expect(here()).toBe('/start/ready');
    expect(at('pin-offer-done')!.textContent).toContain(ru.firstRun.pin.done);
    await eventually(() => expect(document.activeElement).toBe(at('pin-offer-done')));
    expect(at('pin-offer-open')).toBeNull();
    expect(at('pin-setup')).toBeNull();
    expect(server.actions()).toEqual(['check']);

    await press('first-run-finish');
    expect(here()).toBe('/');
    expect(server.actions()).toEqual(['check', 'finish']);
  });

  it('is not offered to somebody who has one', async () => {
    expect((await createDeviceLock(running.privacy).enroll(PIN, PIN)).isOk()).toBe(true);
    await unlock();
    await eventually(() => expect(at('step-next')).not.toBeNull());
    await toTheEnd();
    expect(at('first-run-finish')).not.toBeNull();
    expect(at('pin-offer')).toBeNull();
    expect(at('pin-offer-done')).toBeNull();
  });

  it('is not offered while the device does not say whether there is one', async () => {
    await toTheEnd();
    expect(at('pin-offer')).not.toBeNull();
    store.storage.get = () => Promise.reject(new Error('no storage'));
    await running.privacy.resume();
    await flushPromises();
    expect(running.privacy.failed.value).toBe(true);
    expect(at('pin-offer')).toBeNull();
    expect(at('first-run-finish')).not.toBeNull();
  });
});
