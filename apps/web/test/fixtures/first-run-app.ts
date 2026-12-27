import { createApp, defineComponent, h, type App } from 'vue';
import { createPinia, setActivePinia } from 'pinia';
import { createMemoryHistory, createRouter, type RouteRecordRaw, type Router } from 'vue-router';
import { QueryClient, VueQueryPlugin } from '@tanstack/vue-query';
import { flushPromises } from '@vue/test-utils';
import type { ProfileDto } from '@magermoney/contracts';
import { PRIVACY_KEY } from '@/shared/privacy';
import AppRoot from '../../src/app/App.vue';
import { i18n } from '../../src/app/i18n.js';
import { bindPrivacy } from '../../src/app/privacy.js';
import { routes } from '../../src/app/router.js';
import { startRouting } from '../../src/app/start-routing.js';
import { useSession } from '../../src/modules/auth/index.js';
import { API_KEY, OWNER_KEY } from '../../src/shared/api/use-api.js';
import { apiOf, json, profile } from './income-mount.js';
import { privacyDevice } from './privacy-tab';

/**
 * The app from `App.vue` down with the first run in it, for the tests of who is
 * invited and of the steps. The SDK of the session is the test's own (`says`),
 * the server is `server`, and every screen that is not the wizard is a word.
 */
export const A = '99999999-9999-4999-8999-999999999999';
export const B = '88888888-8888-4888-8888-888888888888';

const encode = (value: unknown) => btoa(JSON.stringify(value)).replace(/=+$/, '');
let issued = 0;
export function sessionOf(id: string) {
  const claims = { sub: id, session_id: `of-${id}`, exp: 4102444800, n: ++issued };
  return {
    access_token: ['x', encode(claims), 'x'].join('.'),
    user: { id, email: id === A ? 'anna@example.com' : 'boris@example.com' },
  };
}

type Answer = Response | Promise<Response>;
export interface Sent {
  action: string;
  owner: string | null | undefined;
  signal: AbortSignal | null | undefined;
}
const STAMP = '2026-12-27T10:00:00.000Z';
export const offer = () => json({ state: 'offer', onboardingCompletedAt: null });
export const done = () => json({ state: 'done', onboardingCompletedAt: STAMP });

/** What the API answers. `onboarding` is asked each time, so a test may change its mind. */
export function fakeServer() {
  const asked: Sent[] = [];
  const own: { onboarding: (action: string) => Answer; routes: Parameters<typeof apiOf>[0] } = {
    onboarding: (action) => (action === 'finish' ? done() : offer()),
    routes: () => undefined,
  };
  const me: ProfileDto = { ...profile, locale: 'ru' } as ProfileDto;
  const rest = apiOf(
    (path, init) => own.routes(path, init) ?? (path === '/me' ? json(me) : undefined),
  );
  async function fetch(path: string, init: RequestInit & { owner?: string | null } = {}) {
    if (path !== '/me/onboarding') return rest(path, init);
    const { action } = JSON.parse(String(init.body)) as { action: string };
    asked.push({ action, owner: init.owner, signal: init.signal });
    const answer = await own.onboarding(action);
    if (answer.ok && ((await answer.clone().json()) as { state: string }).state === 'done')
      me.onboardingCompletedAt = STAMP;
    return answer;
  }
  return Object.assign(own, {
    asked,
    me,
    fetch,
    actions: () => asked.map((a) => a.action),
  });
}

export const settle = async (times = 6) => {
  for (let i = 0; i < times; i++) await flushPromises();
};
export const $ = <T extends HTMLElement>(selector: string) => document.querySelector<T>(selector);
export const at = (id: string) => $(`[data-testid="${id}"]`);
export async function press(id: string) {
  const el = at(id);
  if (!el) throw new Error(`No ${id} on the page`);
  el.dispatchEvent(new Event('pointerdown', { bubbles: true }));
  el.click();
  await settle();
}

const word = (name: string) =>
  defineComponent({
    setup: () => () => h('div', [h('h1', name), h('button', { id: 'any' }, 'x')]),
  });

export interface Running {
  app: App;
  router: Router;
  queryClient: QueryClient;
  privacy: ReturnType<typeof bindPrivacy>;
  close: () => Promise<void>;
}

export async function openApp({
  path = '/',
  server,
  store = privacyDevice(),
  before,
  waitFor = settle,
}: {
  path?: string;
  server: ReturnType<typeof fakeServer>;
  store?: ReturnType<typeof privacyDevice>;
  /** What the device already holds, such as writes parked before a restart. */
  before?: (qc: QueryClient) => void;
  waitFor?: () => Promise<void>;
}): Promise<Running> {
  const pinia = createPinia();
  setActivePinia(pinia);
  const session = useSession();
  const history = createMemoryHistory();
  history.replace(path);
  const router = createRouter({
    history,
    routes: routes.map((route) =>
      String(route.name).startsWith('first-run') || !('component' in route)
        ? route
        : ({ ...route, component: word(String(route.name)) } as RouteRecordRaw),
    ),
  });
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  before?.(queryClient);
  const app = createApp(AppRoot);
  app.use(pinia).use(i18n).use(VueQueryPlugin, { queryClient });
  app.provide(API_KEY, { fetch: server.fetch });
  app.provide(OWNER_KEY, () => session.user.value?.id ?? null);
  const privacy = bindPrivacy(session, store.storage);
  app.provide(PRIVACY_KEY, privacy);
  await startRouting(app, router, session, privacy.closed);
  const host = document.createElement('div');
  host.id = 'app';
  document.body.append(host);
  app.mount(host);
  await waitFor();
  return {
    app,
    router,
    queryClient,
    privacy,
    async close() {
      app.unmount();
      privacy.dispose();
      queryClient.clear();
      await settle(2);
      document.body.innerHTML = '';
    },
  };
}
