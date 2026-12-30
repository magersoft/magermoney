import { vi } from 'vitest';
import { mount, type ComponentMountingOptions } from '@vue/test-utils';
import { QueryClient, VueQueryPlugin } from '@tanstack/vue-query';
import { createPinia } from 'pinia';
import { h, type Component } from 'vue';
import AppShell from '../../src/shared/layout/AppShell.vue';
import { createI18n } from 'vue-i18n';
import { createMemoryHistory, createRouter } from 'vue-router';
import en from '../../src/locales/en.json';
import ru from '../../src/locales/ru.json';
import { API_KEY } from '../../src/shared/api/use-api.js';
import { ruPlural } from '../../src/app/i18n.js';

export const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
export const cur = (code: string) => ({
  code,
  kind: 'fiat',
  scale: 2,
  symbol: null,
  nameRu: null,
  nameEn: null,
  icon: null,
  rateSource: 'open-er-api',
});
/**
 * What `/me` answers. It has to pass the app's own parser, and its currency
 * must not be USD: that is what the display currency falls back to without a
 * profile, so a profile in USD would hide a `/me` that never resolved.
 */
export const profile = {
  id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
  displayName: null,
  locale: 'ru',
  defaultCurrency: 'EUR',
  reportingCurrencies: ['EUR', 'USD'],
  onboardingCompletedAt: null,
  avatarEmoji: null,
  avatarColor: null,
};
export const acc = (id: string, currency: string, over: object = {}) => ({
  id,
  name: `Acc ${currency}`,
  bank: 'B',
  country: 'RU',
  currency,
  kind: 'bank_account',
  cardType: null,
  isSpending: true,
  isPinned: false,
  cardLast4: null,
  cardNetwork: null,
  cardTier: null,
  cardExpires: null,
  colorway: null,
  note: null,
  sortOrder: 0,
  archivedAt: null,
  goalId: null,
  balance: '100',
  balanceRecordedAt: '2026-09-01T00:00:00.000Z',
  ...over,
});

export type Fetch = (path: string, init?: RequestInit) => Promise<Response>;

/** Answers the reference data every screen asks for; `routes` answers the rest, first match wins. */
export function apiOf(
  routes: (path: string, init?: RequestInit) => Response | Promise<Response> | undefined,
): Fetch {
  return async (path, init) => {
    const own = routes(path, init);
    if (own) return own;
    if (path === '/me') return json(profile);
    if (path === '/me/currencies') return json([cur('USD'), cur('EUR'), cur('RUB')]);
    if (path.startsWith('/rates'))
      return json([
        { base: 'EUR', quote: 'USD', value: '1.16', date: '2026-09-17', source: 'api' },
      ]);
    return json([]);
  };
}

/**
 * `inShell` mounts the screen inside `AppShell`. A screen's top-bar title and
 * action are claimed through the shell, so a bare mount has nowhere to put
 * them — and asserting about them without the shell asserts about a
 * configuration the app never renders.
 */
export async function mountAt<C extends Component>(
  component: C,
  at: string,
  fetch: Fetch,
  options: ComponentMountingOptions<C> = {},
  inShell = false,
  /** The app's own client, for a test that needs its policy (the offline one) rather than none. */
  queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  }),
  locale: 'ru' | 'en' = 'ru',
) {
  const blank = { template: '<i />' };
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [
      { path: '/', component: blank },
      { path: '/accounts', name: 'accounts', component: blank },
      { path: '/accounts/new', name: 'account-new', component: blank },
      { path: '/transfers', component: blank },
      { path: '/settings', component: blank },
      { path: '/settings/rates', name: 'rates', component: blank },
      { path: '/settings/currencies', component: blank },
      { path: '/auth/callback', component: blank },
      { path: '/sign-in', name: 'sign-in', component: blank },
      { path: '/accounts/:id', name: 'account', component: blank },
      { path: '/accounts/:id/edit', component: blank },
      { path: '/plan', name: 'plan', component: blank },
      { path: '/plan/income/new', component: blank },
      { path: '/plan/income/:id', component: blank },
      { path: '/plan/income/:id/edit', component: blank },
      { path: '/plan/expenses/new', name: 'expense-new', component: blank },
      { path: '/plan/expenses/:id/edit', name: 'expense-edit', component: blank },
      { path: '/plan/budgets/new', name: 'budget-new', component: blank },
      { path: '/plan/budgets/none', name: 'spends-without-budget', component: blank },
      { path: '/plan/budgets/:id', name: 'budget', component: blank },
      { path: '/plan/budgets/:id/edit', name: 'budget-edit', component: blank },
      { path: '/plan/spends/:id/edit', name: 'spend-edit', component: blank },
      { path: '/goals', name: 'savings', component: blank },
      { path: '/goals/new', name: 'goal-new', component: blank },
      { path: '/goals/:id', name: 'goal', component: blank },
      { path: '/goals/:id/edit', name: 'goal-edit', component: blank },
      { path: '/assets/new', name: 'asset-new', component: blank },
      { path: '/assets/:id', name: 'asset', component: blank },
      { path: '/assets/:id/edit', name: 'asset-edit', component: blank },
      { path: '/close', name: 'close-month', component: blank },
      { path: '/results/:month', name: 'month-result', component: blank },
    ],
  });
  await router.push(at);
  await router.isReady();
  const wrapper = mount(inShell ? (AppShell as unknown as C) : component, {
    ...options,
    ...(inShell ? { slots: { default: () => h(component as Component) } } : {}),
    global: {
      stubs: options.global?.stubs,
      plugins: [
        createPinia(),
        [VueQueryPlugin, { queryClient }],
        createI18n({
          legacy: false,
          locale,
          pluralRules: { ru: ruPlural },
          messages: { ru, en },
        }),
        router,
      ],
      provide: { [API_KEY as unknown as string]: { fetch }, ...options.global?.provide },
    },
    attachTo: document.body,
  } as ComponentMountingOptions<C>);
  // A mounted shell may have started loading the quick or repair sheets.
  await vi.dynamicImportSettled();
  return { wrapper, router };
}
