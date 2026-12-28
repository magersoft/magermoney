import { beforeAll, expect, it, vi } from 'vitest';
import type { App } from 'vue';
import type { PrivacyRecord } from '@/shared/privacy';
import { testBinding } from './fixtures/privacy';

/**
 * TASK-113: the real `main.ts` joins the reset to the app. Without its
 * `provide` the callback page signs in and says nothing, and without the
 * number in the sign-in address the lock silently stays.
 */

const server = vi.hoisted(() => ({
  listener: undefined as ((event: string, session: unknown) => void) | undefined,
  session: null as unknown,
}));
const change = vi.hoisted(() => (event: string, session: unknown) => {
  server.session = session;
  server.listener?.(event, session);
  return { data: { session }, error: null };
});
const owner = '99999999-9999-4999-8999-999999999999';
const sessionOf = (id: string) => ({
  user: { id: owner, email: null },
  access_token: ['x', btoa(JSON.stringify({ sub: owner, session_id: id })), 'x'].join('.'),
});

vi.mock('@/modules/auth/infrastructure/auth-client', () => ({
  createClient: () => ({
    auth: {
      getSession: async () => ({ data: { session: server.session }, error: null }),
      getUser: async () => ({ error: null }),
      signOut: async () => change('SIGNED_OUT', null),
      exchangeCodeForSession: async () => change('SIGNED_IN', sessionOf('after')),
      onAuthStateChange: (listener: typeof server.listener) => {
        server.listener = listener;
        return { data: { subscription: { unsubscribe: () => undefined } } };
      },
    },
  }),
}));
vi.mock('@/app/query', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/app/query')>()),
  cacheRestored: Promise.resolve(),
  clientPersister: undefined,
  sendInTurns: () => () => undefined,
}));
vi.mock('@/app/router', async () => {
  const { createMemoryHistory, createRouter } = await import('vue-router');
  const { AuthCallbackPage, SignInPage } = await import('@/modules/auth');
  const meta = { public: true };
  return {
    router: createRouter({
      history: createMemoryHistory(),
      routes: [
        { path: '/', component: { render: () => null } },
        { path: '/sign-in', name: 'sign-in', component: SignInPage, meta },
        { path: '/auth/callback', name: 'auth-callback', component: AuthCallbackPage, meta },
      ],
    }),
  };
});
vi.mock('@/app/AccountApp.vue', () => ({ default: { render: () => null } }));

const rows = new Map<string, unknown>([
  [
    owner,
    { version: 1, owner, revision: 3, hidden: false, hideGeneration: 0, binding: testBinding() },
  ],
]);
let root: Element & { __vue_app__?: App };
let router: (typeof import('@/app/router'))['router'];
let usePinReset: (typeof import('@/modules/auth'))['usePinReset'];

/** For a state that is on its way; the end of it is only for one that never comes. */
const until = (check: () => void) => vi.waitFor(check, { timeout: 30_000 });

/*
 * `main.ts` starts the app as it loads, and loading it is most of the wait: all
 * of the app is read and compiled first. On a busy machine that alone outlasts
 * a test, so it has its own time and the scenario keeps to what it is about.
 */
beforeAll(async () => {
  const { privacyStorage } = await import('@/shared/privacy');
  vi.spyOn(privacyStorage, 'get').mockImplementation(async (key) => rows.get(key));
  vi.spyOn(privacyStorage, 'update').mockImplementation(async (key, next) => {
    rows.set(key, next(rows.get(key)));
  });
  server.session = sessionOf('before');
  document.body.innerHTML = '<div id="app"></div>';
  root = document.querySelector('#app')!;
  await import('@/app/main');
  ({ router } = await import('@/app/router'));
  ({ usePinReset } = await import('@/modules/auth'));
  await until(() => expect(root.__vue_app__).toBeDefined());
}, 120_000);

it('takes the number of the reset to sign-in and removes the lock on the way back', async () => {
  // As the gate's own button will take it.
  const reset = root.__vue_app__!.runWithContext(() => usePinReset());
  expect((await reset.start()).isOk()).toBe(true);
  await until(() => expect(router.currentRoute.value.name).toBe('sign-in'));
  const { id } = rows.get('pin-reset') as { id: string };
  expect(router.currentRoute.value.query.reset).toBe(id);

  const back = `/auth/callback?reset=${id}&code=x`;
  history.replaceState(null, '', back);
  await router.push(back);
  await until(() => expect(reset.state.value).toBe('done'));
  expect((rows.get(owner) as PrivacyRecord).binding).toBeNull();
  root.__vue_app__!.unmount();
}, 60_000);
