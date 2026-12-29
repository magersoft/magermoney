import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { onlineManager, QueryClient } from '@tanstack/vue-query';
import { ref } from 'vue';
import { APP_UPDATE, createAppUpdate } from '@/app/app-update';
import { SHOW_AFTER } from '@/app/connection-mark';
import { UNSAVED_KEY, type UnsavedWrite } from '@/shared/api/unsaved-writes';
import { testBinding } from './fixtures/privacy';
import { privacyDevice } from './fixtures/privacy-tab';

/** TASK-134: where the line on the connection stands in the real app, and whose it is. */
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
const { $, A, B, at, done, fakeServer, openApp, press, sessionOf, settle } =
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
  const { fetch } = server;
  server.fetch = async (path, init) => {
    if (!onlineManager.isOnline()) throw new TypeError('Failed to fetch');
    return fetch(path, init);
  };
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
  expect(mark()).toMatch(/^Нет связи\./);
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
    expect(mark()).toMatch(/^Нет связи\./);
  });

  it('is built anew for the next account', async () => {
    await open();
    const before = $('[data-testid="connection"]');
    await says('SIGNED_IN', sessionOf(B));
    await vi.waitFor(() => expect(mark()).not.toBeNull());
    expect($('[data-testid="connection"]')).not.toBe(before);
  });
});

/*
 * The «+» of the shell holds the accounts from the start on, on every screen.
 * They are read anew only by a screen that is made of them.
 */
it('dates a screen by its own answers, not by those the shell holds', async () => {
  vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-12-27T12:40:00') });
  onlineManager.setOnline(true);
  try {
    await open({ path: '/accounts', real: ['accounts', 'settings'] });
    const { queryClient, router } = running!;
    const accounts = queryClient.getQueryCache().find({ queryKey: ['accounts'] })!;
    await vi.waitFor(() => expect(accounts.state.status).toBe('success'));

    /* From here the time a lost connection is given before it is told of passes by itself. */
    vi.useFakeTimers({
      toFake: ['Date', 'setTimeout', 'clearTimeout'],
      now: new Date('2026-12-27T13:10:00'),
    });
    await router.push('/settings');
    const profile = queryClient.getQueryCache().find({ queryKey: ['me'] })!;
    const asked = queryClient.refetchQueries({ queryKey: ['me'] });
    await vi.advanceTimersByTimeAsync(1000);
    await asked;
    expect(accounts.getObserversCount()).toBeGreaterThan(0);
    expect(new Date(accounts.state.dataUpdatedAt).getMinutes()).toBe(40);
    expect(new Date(profile.state.dataUpdatedAt).getMinutes()).toBe(10);
    onlineManager.setOnline(false);
    await vi.advanceTimersByTimeAsync(SHOW_AFTER);
    expect(mark()).toBe('Нет связи. Данные на 13:10');

    /* The accounts themselves are of 12:40, whoever else holds them. */
    await router.push('/accounts');
    await vi.waitFor(() => expect(mark()).toBe('Нет связи. Данные на 12:40'), 2000);
  } finally {
    vi.useRealTimers();
  }
});

describe('next to the notices', () => {
  const unsaved: UnsavedWrite[] = [
    {
      id: 'u1',
      mutationKey: ['accounts', 'record-balance'],
      variables: {
        ownerId: A,
        id: 'x',
        input: { amount: '7', recordedAt: '2026-12-01T10:00:00Z' },
      },
      status: 400,
      code: 'VALIDATION',
      madeAt: 0,
      refusedAt: 0,
    },
  ];
  const hold = (qc: QueryClient) => qc.setQueryData(UNSAVED_KEY, unsaved);
  function update() {
    const apply = vi.fn(async () => undefined);
    const fake = { ...createAppUpdate(new QueryClient(), apply), available: ref(true), apply };
    return { apply, provide: (app: import('vue').App) => void app.provide(APP_UPDATE, fake) };
  }
  const button = (within: string, words: string) =>
    [...document.querySelectorAll<HTMLElement>(`${within} button`)].find(
      (el) => el.textContent!.trim() === words,
    );
  const shown = () =>
    [...document.querySelectorAll<HTMLElement>('[data-notice]')].map((el) => el.dataset.testid);

  it('stands above them and leaves the writes that were not saved first', async () => {
    await open({ before: hold });
    expect(shown()[0]).toBe('unsaved-status');
    const line = $('[data-mark]')!;
    const notice = at('unsaved-notice')!;
    expect(line.compareDocumentPosition(notice) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(at('shell-mark')!.contains(notice)).toBe(false);
  });

  it('shows one of them at a time', async () => {
    await open({ before: hold, provide: update().provide });
    expect(shown()).toHaveLength(2);
    /* Tailwind's own rule on the slot, applied by hand: there is no stylesheet here. */
    const [, rule] = /\[&>(\S+)\]:hidden/.exec(at('notices')!.className)!;
    const hidden = [...document.querySelectorAll(`[data-testid="notices"] > ${rule}`)];
    expect(hidden.map((el) => el.textContent)).toEqual([expect.stringContaining('новая версия')]);
  });

  it('offers the new version in the list of what was not saved, and keeps the list', async () => {
    const { apply, provide } = update();
    await open({ before: hold, provide });
    await press('unsaved-notice');
    const list = '[data-testid="unsaved-sheet"]';
    await vi.waitFor(() => expect($(list)).not.toBeNull());
    expect($(list)!.textContent).toContain('Доступна новая версия');
    button(list, 'Обновить')!.click();
    await settle();
    expect(apply).not.toHaveBeenCalled();
    const dialog = '[role="alertdialog"]';
    expect($(dialog)!.textContent).toContain('останутся в списке');
    button(dialog, 'Обновить')!.click();
    await settle();
    expect(apply).toHaveBeenCalledOnce();
    expect(running!.queryClient.getQueryData(UNSAVED_KEY)).toEqual(unsaved);
  });

  it('says nothing of a version in the list when there is none', async () => {
    await open({ before: hold });
    await press('unsaved-notice');
    await vi.waitFor(() => expect($('[data-testid="unsaved-sheet"]')).not.toBeNull());
    expect($('[data-testid="unsaved-sheet"]')!.textContent).not.toContain('версия');
  });
});
