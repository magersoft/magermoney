import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DOMWrapper, flushPromises, mount, type VueWrapper } from '@vue/test-utils';
import { h } from 'vue';
import { QueryClient, VueQueryPlugin } from '@tanstack/vue-query';
import { createPinia } from 'pinia';
import { createI18n } from 'vue-i18n';
import { RouterView, createMemoryHistory, createRouter, type Router } from 'vue-router';
import en from '../src/locales/en.json';
import ru from '../src/locales/ru.json';
import { ruPlural } from '../src/app/i18n.js';
import { API_KEY } from '../src/shared/api/use-api.js';
import AccountsScreen from '../src/modules/accounts/ui/AccountsScreen.vue';
import AppShell from '../src/shared/layout/AppShell.vue';
import { resetDisplayCurrency } from '../src/modules/rates/application/use-display-currency.js';
import { acc, apiOf, json } from './fixtures/income-mount.js';
import { amountsSwitch, giveWidth, wholePage } from './fixtures/hidden-amounts.js';

vi.mock('@magermoney/ui', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@magermoney/ui')>();
  return { ...actual, useToast: () => ({ toast: vi.fn() }) };
});

const uuid = (n: number) => `${String(n).repeat(8)}-1111-4111-8111-111111111111`;
const [ONE, TWO, THREE, OLD] = [uuid(1), uuid(2), uuid(3), uuid(4)];
const ACCOUNTS = [
  acc(ONE, 'USD', { name: 'Первый', bank: 'Alpha', sortOrder: 0 }),
  acc(TWO, 'EUR', { name: 'Второй', bank: 'Beta', sortOrder: 1, kind: 'card' }),
  acc(THREE, 'USD', { name: 'Третий', bank: 'Alpha', sortOrder: 2 }),
  acc(OLD, 'USD', { name: 'Старый', archivedAt: '2026-01-01T00:00:00.000Z' }),
];

/** Two panes stand side by side from 64rem up. */
const WIDE = 1440;
const PHONE = 390;
const resize = async (width: number) => {
  (window as unknown as { happyDOM: { setViewport(v: object): void } }).happyDOM.setViewport({
    width,
    height: 900,
  });
  await flushPromises();
};

const mounted: VueWrapper[] = [];
let router: Router;
async function open(at: string, width: number, accounts: unknown[] = ACCOUNTS, answer = json) {
  await resize(width);
  const blank = { template: '<h1>Другой экран</h1>' };
  router = createRouter({
    history: createMemoryHistory(),
    routes: [
      { path: '/', component: blank },
      { path: '/accounts', component: AccountsScreen, meta: { wide: true } },
      { path: '/accounts/new', component: blank },
      { path: '/accounts/:id', component: AccountsScreen, meta: { wide: true } },
      { path: '/accounts/:id/edit', component: blank },
      { path: '/:rest(.*)', component: blank },
    ],
  });
  await router.push(at);
  const fetch = apiOf((path) => {
    if (path === '/accounts') return answer(accounts);
    const journal = path.match(/^\/accounts\/([\w-]+)\/balances/);
    if (journal)
      return json([
        {
          id: uuid(9),
          accountId: journal[1],
          amount: '100',
          recordedAt: new Date().toISOString(),
          origin: 'manual',
          transferId: null,
          inflowId: null,
          note: null,
        },
      ]);
    return undefined;
  });
  const wrapper = mount(AppShell, {
    attachTo: document.body,
    slots: { default: () => h(RouterView) },
    global: {
      plugins: [
        createPinia(),
        [
          VueQueryPlugin,
          { queryClient: new QueryClient({ defaultOptions: { queries: { retry: false } } }) },
        ],
        createI18n({
          legacy: false,
          locale: 'ru',
          pluralRules: { ru: ruPlural },
          messages: { ru, en },
        }),
        router,
      ],
      provide: { [API_KEY as unknown as string]: { fetch } },
    },
  });
  mounted.push(wrapper);
  /* happy-dom takes a query for unmatched until its first resize, and would miss the first narrowing. */
  window.dispatchEvent(new Event('resize'));
  await flushPromises();
  await flushPromises();
}

const body = () => new DOMWrapper(document.body);
const all = (id: string) => body().findAll(`[data-testid="${id}"]`);
const get = (id: string) => body().get(`[data-testid="${id}"]`);
const rows = () =>
  body()
    .findAll('a[data-testid^="account-row-"]')
    .map((a) => a.attributes('href')!.split('/').pop());
const chosen = () =>
  body()
    .findAll('a[data-testid^="account-row-"][aria-current]')
    .map((a) => a.attributes('href')!.split('/').pop());
const name = () => get('account-name').text();
const go = async (id: string) => {
  await get(`account-row-${id}`).trigger('click');
  await flushPromises();
};
/** Cards only: leaves the second account. */
async function onlyCards() {
  await get('accounts-filter-open').trigger('click');
  await flushPromises();
  await get('filter-kind-card').trigger('click');
  await get('filter-apply').trigger('click');
  await flushPromises();
}

let hidden: ReturnType<typeof amountsSwitch>;
beforeEach(() => {
  resetDisplayCurrency();
  giveWidth(688);
  hidden = amountsSwitch(false);
});
afterEach(async () => {
  for (const w of mounted.splice(0)) w.unmount();
  document.body.innerHTML = '';
  vi.unstubAllGlobals();
  await resize(1024);
});

describe('the accounts in a wide window', () => {
  it('stand beside the first of them, and the address stays the list', async () => {
    await open('/accounts', WIDE);

    expect(rows()).toEqual([ONE, THREE, TWO]);
    expect(name()).toBe('Первый');
    expect(chosen()).toEqual([ONE]);
    expect(router.currentRoute.value.path).toBe('/accounts');
  });

  it('keep the list where it was while another account opens beside it', async () => {
    await open('/accounts', WIDE);
    const list = get('accounts-list').element;
    await go(TWO);

    expect(router.currentRoute.value.path).toBe(`/accounts/${TWO}`);
    expect(name()).toBe('Второй');
    expect(chosen()).toEqual([TWO]);
    expect(get('accounts-list').element).toBe(list);

    router.back();
    await flushPromises();
    await vi.waitFor(() => expect(name()).toBe('Первый'));
    expect(get('accounts-list').element).toBe(list);
  });

  it('open on the account of a direct link', async () => {
    await open(`/accounts/${THREE}`, WIDE);
    expect(name()).toBe('Третий');
    expect(chosen()).toEqual([THREE]);
    expect(rows()).toHaveLength(3);
  });

  it('open the archive for an account that is in it', async () => {
    await open(`/accounts/${OLD}`, WIDE);
    expect(name()).toBe('Старый');
    expect(chosen()).toEqual([OLD]);
    expect(body().get('[aria-controls="archived-accounts"]').attributes('aria-expanded')).toBe(
      'true',
    );
  });

  it('put nothing on the page twice: a heading, an action, a scene', async () => {
    for (const [at, title] of [
      ['/accounts', ru.accounts.title],
      [`/accounts/${TWO}`, 'Второй'],
    ] as const) {
      await open(at, WIDE);
      expect(
        body()
          .findAll('main h1')
          .map((x) => x.text()),
      ).toEqual([title]);
      for (const id of ['account-record', 'account-edit', 'accounts-add-action', 'account-pin'])
        expect(all(id), id).toHaveLength(1);
      expect(body().findAll('[data-slot="relief-stage"], [role="slider"]')).toHaveLength(1);
      /* Every account is a link once: a stop on the way of Tab is never repeated. */
      const links = body()
        .findAll('main a')
        .map((a) => a.attributes('href'));
      expect(new Set(links).size).toBe(links.length);
      expect(get('page-title').text()).toBe(title);
      for (const w of mounted.splice(0)) w.unmount();
      document.body.innerHTML = '';
    }
  });

  it('show the first of what a filter leaves, but never close the account that was chosen', async () => {
    await open('/accounts', WIDE);
    await onlyCards();
    expect(rows()).toEqual([TWO]);
    expect(name()).toBe('Второй');

    await go(TWO);
    await body().get('[data-slot="filter-chip-remove"]').trigger('click');
    await flushPromises();
    expect(name()).toBe('Второй');
  });

  it('are one column where there is nothing to open, and where nothing came', async () => {
    await open('/accounts', WIDE, []);
    expect(all('accounts-add')).toHaveLength(1);
    expect(all('accounts-detail')).toHaveLength(0);
    for (const w of mounted.splice(0)) w.unmount();
    document.body.innerHTML = '';

    await open(`/accounts/${ONE}`, WIDE, [], () => json({ code: 'internal', message: '' }, 500));
    await vi.waitFor(() => expect(body().findAll('main button')).toHaveLength(1));
  });
});

describe('the accounts on a phone', () => {
  it('are the list alone, and one account alone', async () => {
    await open('/accounts', PHONE);
    expect(rows()).toHaveLength(3);
    expect(all('account-card')).toHaveLength(0);
    expect(chosen()).toEqual([]);

    await go(TWO);
    expect(rows()).toHaveLength(0);
    expect(name()).toBe('Второй');
    expect(
      body()
        .findAll('main h1')
        .map((x) => x.text()),
    ).toEqual(['Второй']);
  });

  it('come back filtered as they were left', async () => {
    await open('/accounts', PHONE);
    await onlyCards();
    await go(TWO);
    router.back();
    await vi.waitFor(() => expect(rows()).toEqual([TWO]));
    expect(all('accounts-filter-count')).toHaveLength(1);
  });

  it('come back filtered from the form of an account too, and unfiltered from another screen', async () => {
    await open('/accounts', PHONE);
    await onlyCards();
    await go(TWO);
    await router.push(`/accounts/${TWO}/edit`);
    await flushPromises();
    await router.push('/accounts');
    await flushPromises();
    expect(rows()).toEqual([TWO]);

    await router.push('/plan');
    await flushPromises();
    await router.push('/accounts');
    await flushPromises();
    expect(rows()).toHaveLength(3);
  });
});

describe('a window that changes its width', () => {
  it('keeps the open account as it is, and the filter of the list', async () => {
    await open('/accounts', WIDE);
    await onlyCards();
    await go(TWO);
    const card = get('account-card').element;

    await resize(PHONE);
    expect(rows()).toHaveLength(0);
    expect(get('account-card').element).toBe(card);

    await resize(WIDE);
    expect(get('account-card').element).toBe(card);
    expect(rows()).toEqual([TWO]);
    expect(chosen()).toEqual([TWO]);
  });

  it('goes back to the list where nobody chose an account', async () => {
    await open('/accounts', WIDE);
    await resize(PHONE);
    expect(rows()).toHaveLength(3);
    expect(all('account-card')).toHaveLength(0);
    expect(get('page-title').text()).toBe(ru.accounts.title);
    expect(all('accounts-add-action')).toHaveLength(1);
    expect(all('account-edit')).toHaveLength(0);
  });

  it('does not take away what is being typed', async () => {
    await open('/accounts', WIDE);
    await get('account-record').trigger('click');
    await flushPromises();
    const field = body().get<HTMLInputElement>('[data-slot="quick-action-amount"] input');
    await field.setValue('250');

    await resize(PHONE);
    expect(body().get<HTMLInputElement>('[data-slot="quick-action-amount"] input').element).toBe(
      field.element,
    );
    expect(field.element.value).toBe('250');

    /* Closed, the sheet leaves what the address is about: the list. */
    field.element.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    await vi.waitFor(() => expect(all('account-card')).toHaveLength(0));
    expect(rows()).toHaveLength(3);
  });
});

describe('two panes while amounts are hidden', () => {
  it('are the same page for larger and for smaller amounts', async () => {
    hidden.value = true;
    const pages = new Set<string>();
    for (const [one, two, three] of [
      ['100', '200', '300'],
      ['300', '200', '100'],
      ['-5', '0', '9000000'],
      ['0', '-1', '0'],
    ]) {
      await open('/accounts', WIDE, [
        { ...ACCOUNTS[0]!, balance: one },
        { ...ACCOUNTS[1]!, balance: two },
        { ...ACCOUNTS[2]!, balance: three },
      ]);
      pages.add(wholePage());
      for (const w of mounted.splice(0)) w.unmount();
      document.body.innerHTML = '';
    }
    expect(pages.size).toBe(1);
  });
});
