import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { onlineManager } from '@tanstack/vue-query';
import { UNSAVED_KEY } from '@/shared/api/unsaved-writes';
import { testBinding } from './fixtures/privacy';
import { privacyDevice } from './fixtures/privacy-tab';

/** TASK-134: where the line on the connection stands in the real app, and whose it is. */
type Listener = (event: string, session: unknown) => void;
const device = vi.hoisted(() => ({
  session: null as { access_token: string; user: { id: string; email: string } } | null,
  listener: undefined as Listener | undefined,
}));
vi.mock('@supabase/supabase-js', () => ({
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
const { $, A, B, at, done, fakeServer, openApp, sessionOf, settle } =
  await import('./fixtures/first-run-app');

const says = async (event: string, session: typeof device.session) => {
  device.session = session;
  device.listener?.(event, session);
  await settle();
};
let running: Awaited<ReturnType<typeof openApp>> | undefined;
async function open(over: Partial<Parameters<typeof openApp>[0]> = {}) {
  const server = fakeServer();
  server.onboarding = () => done();
  return (running = await openApp({ server, path: '/accounts', ...over }));
}
const mark = () => $('[data-mark]')?.textContent?.replace(/\s+/g, ' ').trim() ?? null;

beforeEach(() => {
  device.session = sessionOf(A);
  onlineManager.setOnline(false);
});
afterEach(async () => {
  await running?.close();
  running = undefined;
  onlineManager.setOnline(true);
});

const PRIVATE = ['/', '/accounts', '/accounts/x', '/plan', '/goals', '/transfers', '/close'];
const ALSO = ['/settings', '/settings/rates', '/settings/lock', '/start/currencies'];
it.each([...PRIVATE, ...ALSO])('says at %s that there is no network', async (path) => {
  await open({ path });
  expect(mark()).toMatch(/^Нет сети\./);
  expect(document.querySelectorAll('[data-mark]')).toHaveLength(1);
});

describe('whose it is', () => {
  it('is not on a public screen, before a sign-in and after the session has ended', async () => {
    device.session = null;
    await open({ path: '/sign-in' });
    expect(mark()).toBeNull();
    await says('SIGNED_IN', sessionOf(A));
    await running!.router.push('/accounts');
    await settle();
    expect(mark()).not.toBeNull();
    await says('SIGNED_OUT', null);
    await vi.waitFor(() => expect(running!.router.currentRoute.value.path).toBe('/sign-in'));
    expect(mark()).toBeNull();
  });

  it('is not in the page behind the lock, and is back once it opens', async () => {
    const store = privacyDevice();
    store.rows.set(A, {
      version: 1,
      owner: A,
      hidden: false,
      hideGeneration: 0,
      revision: 1,
      binding: testBinding(),
    });
    await open({ store });
    expect($('[data-slot="lock-screen"]')).not.toBeNull();
    expect(mark()).toBeNull();
    expect(document.body.textContent).not.toContain('Данные на');
    await running!.privacy.unlock(async () => true);
    await settle();
    expect(mark()).toMatch(/^Нет сети\./);
  });

  it('is built anew for the next account', async () => {
    await open();
    const before = $('[data-testid="connection"]');
    await says('SIGNED_IN', sessionOf(B));
    await vi.waitFor(() => expect(mark()).not.toBeNull());
    expect($('[data-testid="connection"]')).not.toBe(before);
  });
});

describe('next to the notices', () => {
  const unsaved = [
    { id: 'u1', key: ['accounts', 'record-balance'], variables: { ownerId: A }, reason: 'x' },
  ];
  const shown = () =>
    [...document.querySelectorAll<HTMLElement>('[data-notice]')].map((el) => el.dataset.testid);

  it('stands above them and leaves the writes that were not saved first', async () => {
    await open({ before: (qc) => qc.setQueryData(UNSAVED_KEY, unsaved) });
    expect(shown()[0]).toBe('unsaved-status');
    const line = $('[data-mark]')!;
    const notice = at('unsaved-notice')!;
    expect(line.compareDocumentPosition(notice) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(at('shell-mark')!.contains(notice)).toBe(false);
  });
});
