import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils';
import { QueryClient, VueQueryPlugin } from '@tanstack/vue-query';
import { createPinia } from 'pinia';
import { h } from 'vue';
import { createI18n } from 'vue-i18n';
import { createMemoryHistory, createRouter, RouterView } from 'vue-router';
import AppShell from '../src/shared/layout/AppShell.vue';
import { routes } from '../src/app/router.js';
import { ruPlural } from '../src/app/i18n.js';
import { API_KEY } from '../src/shared/api/use-api.js';
import en from '../src/locales/en.json';
import ru from '../src/locales/ru.json';
import { json, profile } from './fixtures/income-mount.js';
import {
  accountsNow,
  ACC_USD,
  budget,
  closeApi,
  expense,
  octoberClosed,
  septemberLegacy,
  SOURCE,
} from './fixtures/snapshots.js';

/**
 * Every routed screen inside the shell, because the bar is where they meet:
 * what a screen puts there is only right next to the way back and the title it
 * shares the line with. Widths are the browser's to judge (`e2e/top-bar.spec.ts`).
 */
vi.mock('../src/modules/auth/infrastructure/supabase.js', () => ({
  supabase: () => ({ auth: { signOut: async () => ({ error: null }) } }),
}));

const goal = {
  id: 'f1111111-1111-4111-8111-111111111111',
  name: 'Flat',
  icon: null,
  color: null,
  targetAmount: '10000',
  currency: 'USD',
  targetDate: null,
  achievedAt: null,
  archivedAt: null,
  sortOrder: 0,
};
const asset = {
  id: 'f2222222-2222-4222-8222-222222222222',
  name: 'Bicycle',
  icon: null,
  color: null,
  currency: 'EUR',
  countsInTotal: true,
  acquiredOn: null,
  purchasePrice: null,
  archivedAt: null,
  value: '900',
  valuedOn: '2026-09-01',
};

/**
 * Every address a person can open, with the action its bar carries in Russian.
 * The account's two forms still save from the bar and are left out: TASK-132
 * moves that button to the foot of the form.
 */
const SCREENS: [path: string, action: string | null][] = [
  ['/', null],
  ['/accounts', 'Добавить'],
  [`/accounts/${ACC_USD}`, 'Изменить'],
  ['/transfers', null],
  ['/plan', 'Добавить'],
  ['/plan?tab=expenses', 'Добавить'],
  ['/plan?tab=budgets', 'Добавить'],
  ['/plan/income/new', null],
  [`/plan/income/${SOURCE}`, 'Записать'],
  [`/plan/income/${SOURCE}/edit`, null],
  ['/plan/expenses/new', null],
  [`/plan/expenses/${expense.id}/edit`, null],
  ['/plan/budgets/new', null],
  [`/plan/budgets/${budget.id}/edit`, null],
  ['/goals', 'Добавить'],
  ['/goals?tab=assets', 'Добавить'],
  ['/goals?tab=results', null],
  ['/close', null],
  ['/results/2026-10', 'Закрыть заново'],
  ['/goals/new', null],
  [`/goals/${goal.id}`, 'Изменить'],
  [`/goals/${goal.id}/edit`, null],
  ['/assets/new', null],
  [`/assets/${asset.id}`, 'Обновить оценку'],
  [`/assets/${asset.id}/edit`, null],
  ['/settings', null],
  ['/settings/currencies', null],
  ['/settings/rates', 'Обновить'],
  ['/settings/lock', null],
];
/** Sections of the phone's pill: a visit starts there, so nothing lies behind them. */
const STARTS = ['/', '/accounts', '/plan', '/goals'];

let shell: VueWrapper | undefined;
/** A phone's: from 64rem up the accounts have one of them open beside the list, and the corner is that account's. */
const PHONE = 390;
const setWidth = (width: number) =>
  (window as unknown as { happyDOM: { setViewport(v: object): void } }).happyDOM.setViewport({
    width,
  });

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-12-15T10:00:00Z') });
});
afterEach(() => {
  shell?.unmount();
  shell = undefined;
  document.body.innerHTML = '';
  vi.useRealTimers();
  setWidth(1024);
});

async function open(path: string, locale: 'ru' | 'en', width = PHONE) {
  setWidth(width);
  const { fetch } = closeApi(
    {
      snapshots: [septemberLegacy, { ...octoberClosed, takenOn: '2026-12-02' }],
      budgets: [budget],
      expenses: [expense],
      accounts: accountsNow,
    },
    (p) =>
      p === '/goals'
        ? json([goal])
        : p === '/assets'
          ? json([asset])
          : p === '/me'
            ? json({ ...profile, locale })
            : undefined,
  );
  const router = createRouter({ history: createMemoryHistory(), routes });
  await router.push(path);
  await router.isReady();
  shell = mount(AppShell, {
    global: {
      plugins: [
        createPinia(),
        router,
        [
          VueQueryPlugin,
          { queryClient: new QueryClient({ defaultOptions: { queries: { retry: false } } }) },
        ],
        createI18n({
          legacy: false,
          locale,
          fallbackLocale: 'en',
          messages: { ru, en },
          pluralRules: { ru: ruPlural },
        }),
      ],
      provide: { [API_KEY as unknown as string]: { fetch } },
    },
    slots: { default: () => h(RouterView) },
    attachTo: document.body,
  });
  const bar = shell.get('header');
  const actions = () =>
    bar.findAll('button').filter((b) => b.attributes('data-testid') !== 'nav-back');
  return { shell, bar, actions };
}

describe.each(['ru', 'en'] as const)('the bar of every screen, in %s', (locale) => {
  it.each(SCREENS)('%s', async (path, expected) => {
    const { bar, actions } = await open(path, locale);
    await vi.waitFor(async () => {
      await flushPromises();
      expect(actions().map((b) => b.text()).length).toBe(expected === null ? 0 : 1);
    });

    const back = bar.find('[data-testid="nav-back"]');
    expect(back.exists()).toBe(!STARTS.includes(path.split('?')[0]!));
    if (back.exists()) expect(back.text()).toBe(locale === 'ru' ? 'Назад' : 'Back');

    const [action] = actions();
    if (!action) return;
    if (locale === 'ru') expect(action.text()).toBe(expected);
    /* The word that is seen has to be in the name that is spoken (WCAG 2.5.3). */
    expect(action.attributes('aria-label')).toContain(action.text());
    /* On a narrow phone the glyph is all there is to see, so every action has one. */
    expect(action.find('[data-testid="page-action-icon"]').exists()).toBe(true);
  });
});

it('gives the corner of a wide window to the account that is open beside the list', async () => {
  const { shell, actions } = await open('/accounts', 'ru', 1024);
  await vi.waitFor(() => expect(actions().map((b) => b.text())).toEqual(['Изменить']));
  expect(shell.findAll('main [data-testid="accounts-add-action"]')).toHaveLength(1);
});

/* Adding is the list's first row. The same thing twice on one screen is two things to tell apart. */
it('offers to add a currency in one place', async () => {
  const { shell } = await open('/settings/currencies', 'ru');
  await vi.waitFor(() =>
    expect(shell.find('[data-testid="currencies-picker"]').exists()).toBe(true),
  );
  expect(shell.html().split('Добавить валюту')).toHaveLength(2);
});

it('takes focus from the way back to the action, and to the screen after it', async () => {
  const { bar, actions } = await open('/settings/rates', 'ru');
  await vi.waitFor(() => expect(actions()).toHaveLength(1));
  const stops = bar
    .findAll('button, a')
    .filter((el) => !el.classes().includes('hidden') && !el.element.closest('nav'));
  expect(stops.map((el) => el.attributes('data-testid'))).toEqual(['nav-back', 'rates-refresh']);
});
