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
import { amountsSwitch, giveWidth, stillClock, wholePage } from './fixtures/hidden-amounts.js';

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
let client: QueryClient;
/** What the server holds, for a test that changes it from another device. */
let served: unknown[] = [];
/** How the server answers a balance written down. */
let onRecord: () => Response | Promise<Response> = () => json(entryOf(ONE), 201);
const entryOf = (accountId: string, over: object = {}) => ({
  id: uuid(9),
  accountId,
  amount: '100',
  recordedAt: new Date().toISOString(),
  origin: 'manual',
  transferId: null,
  inflowId: null,
  note: null,
  ...over,
});
async function open(
  at: string,
  width: number,
  accounts: unknown[] = ACCOUNTS,
  answer = json,
  journalOf = (id: string): unknown[] => [entryOf(id)],
) {
  await resize(width);
  served = accounts;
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
  client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  const fetch = apiOf((path, init) => {
    if (path === '/accounts') return answer(served);
    if (path.endsWith('/balances') && init?.method === 'POST') return onRecord() as Response;
    if (init?.method === 'DELETE') {
      served = served.filter((a) => !path.endsWith((a as { id: string }).id));
      return new Response(null, { status: 204 });
    }
    const journal = path.match(/^\/accounts\/([\w-]+)\/balances/);
    if (journal) return json(journalOf(journal[1]!));
    return undefined;
  });
  const wrapper = mount(AppShell, {
    attachTo: document.body,
    slots: { default: () => h(RouterView) },
    global: {
      plugins: [
        createPinia(),
        [VueQueryPlugin, { queryClient: client }],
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

const SHEET = '[data-slot="quick-action-amount"] input';
const typed = () => body().find<HTMLInputElement>(SHEET);
/** Opens a sheet over the account on the screen and types an amount in it. */
async function type(amount: string, sheet: 'record' | 'transfer' = 'record') {
  await get(`account-${sheet}`).trigger('click');
  await flushPromises();
  await typed().setValue(amount);
}
/** The accounts change on another device, and this window hears of it. */
async function elsewhere(change: (accounts: unknown[]) => unknown[]) {
  served = change(served);
  await client.invalidateQueries();
  await flushPromises();
  await flushPromises();
}
const without = (id: string) => (accounts: unknown[]) =>
  accounts.filter((a) => (a as { id: string }).id !== id);
const archivedNow = (id: string) => (accounts: unknown[]) =>
  accounts.map((a) =>
    (a as { id: string }).id === id
      ? { ...(a as object), archivedAt: '2026-12-01T00:00:00.000Z' }
      : a,
  );
/** Leaves the accounts worth so much and more. */
async function from(min: string) {
  await get('accounts-filter-open').trigger('click');
  await flushPromises();
  await get('filter-min').get('input').setValue(min);
  await get('filter-apply').trigger('click');
  await flushPromises();
}
const escape = async () => {
  typed().element.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
  await flushPromises();
};
/** The first two are worth more than 150, the third is not. */
const RICH = [
  { ...ACCOUNTS[0]!, balance: '200' },
  { ...ACCOUNTS[1]!, balance: '900' },
  ...ACCOUNTS.slice(2),
];

let hidden: ReturnType<typeof amountsSwitch>;
beforeEach(() => {
  resetDisplayCurrency();
  giveWidth(688);
  hidden = amountsSwitch(false);
  onRecord = () => json(entryOf(ONE), 201);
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

  it.each([WIDE, PHONE])(
    'show the archive at once to a link that asks for it, at %i px',
    async (width) => {
      const seen = vi.spyOn(Element.prototype, 'scrollIntoView');
      await open('/accounts?archive=open', width);
      expect(rows()).toContain(OLD);
      /* Beside an account the list scrolls by itself, and the page stays (`accounts-panes.spec.ts`). */
      const scrolled = width === PHONE ? ['archived-accounts'] : [];
      expect(seen.mock.contexts.map((el) => (el as Element).id)).toEqual(scrolled);
      /* Folded again by hand, it stays folded. */
      await body().get('[aria-controls="archived-accounts"]').trigger('click');
      expect(rows()).not.toContain(OLD);
      expect(seen).toHaveBeenCalledTimes(scrolled.length);
      seen.mockRestore();
    },
  );

  it('leave the archive folded, and the page where it is, for any other link', async () => {
    const seen = vi.spyOn(Element.prototype, 'scrollIntoView');
    await open('/accounts', PHONE);
    expect(rows()).not.toContain(OLD);
    expect(seen).not.toHaveBeenCalled();
    seen.mockRestore();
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
      expect(body().findAll('[data-slot="relief-stage"]')).toHaveLength(1);
      const bars = body().findAll('[role="slider"]');
      expect(bars).toHaveLength(1);
      expect(bars[0]!.attributes('aria-label')).toBe(ru.accounts.shares.title);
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

  it('do not change the account that stands open because the list was filtered', async () => {
    await open('/accounts', WIDE);
    const card = get('account-card').element;
    await onlyCards();
    expect(rows()).toEqual([TWO]);
    expect(name()).toBe('Первый');
    expect(get('account-card').element).toBe(card);

    await go(TWO);
    await body().get('[data-slot="filter-chip-remove"]').trigger('click');
    await flushPromises();
    expect(name()).toBe('Второй');
  });

  it('do not change it because it went to the archive, and mark it there', async () => {
    await open('/accounts', WIDE);
    await elsewhere(archivedNow(ONE));
    expect(name()).toBe('Первый');
    expect(chosen()).toEqual([ONE]);
  });

  it('open the next one when it was deleted, and focus is on its name and not lost', async () => {
    await open('/accounts', WIDE);
    await elsewhere(without(ONE));
    expect(name()).toBe('Второй');
    expect(chosen()).toEqual([TWO]);
    await vi.waitFor(() => expect(document.activeElement).toBe(get('account-name').element));
  });

  it('bring the open account into the view of the list', async () => {
    const place = vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (
      this: Element,
    ) {
      const top = this.matches('[aria-current]') ? 1200 : 0;
      return { top, bottom: top + (top ? 60 : 800) } as DOMRect;
    });
    try {
      await open(`/accounts/${THREE}`, WIDE);
      const list = body().get(`section[aria-label="${ru.accounts.title}"]`).element;
      expect(list.scrollTop).toBe(1200 + 60 + 16 - 800);
    } finally {
      place.mockRestore();
    }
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

  it('puts the two side by side from 64rem and not before', async () => {
    await open(`/accounts/${TWO}`, 1023);
    expect(rows()).toHaveLength(0);
    await resize(1024);
    expect(rows()).toHaveLength(3);
    await resize(768);
    expect(rows()).toHaveLength(0);
  });

  it('does not take away the filter that is being set', async () => {
    await open(`/accounts/${TWO}`, WIDE);
    await get('accounts-filter-open').trigger('click');
    await flushPromises();
    await get('filter-min').get('input').setValue('150');
    const field = get('filter-min').get('input').element;

    await resize(PHONE);
    expect(get('filter-min').get('input').element).toBe(field);
    await get('filter-apply').trigger('click');
    await flushPromises();
    await vi.waitFor(() => expect(rows()).toHaveLength(0));
    await resize(WIDE);
    expect(all('accounts-filter-count')).toHaveLength(1);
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

describe('a sheet open over the account beside the list', () => {
  const kept = (account: string, amount: string) => {
    expect(name()).toBe(account);
    expect(typed().exists()).toBe(true);
    expect(typed().element.value).toBe(amount);
  };

  it.each(['record', 'transfer'] as const)(
    'stays with what was typed when the account goes to the archive elsewhere (%s)',
    async (sheet) => {
      await open('/accounts', WIDE);
      await type('4321', sheet);
      await elsewhere(archivedNow(ONE));
      kept('Первый', '4321');
    },
  );

  it('stays when the server refuses an amount that took the account out of the filter', async () => {
    await open('/accounts', WIDE, RICH);
    await from('150');
    expect(rows()).toEqual([ONE, TWO]);
    let refuse = () => {};
    const refused = new Promise<Response>((done) => {
      refuse = () => done(json({ code: 'validation_failed', message: '' }, 422));
    });
    onRecord = () => refused;
    await type('43');
    await body().get('[data-slot="quick-action-confirm"]').trigger('click');
    await vi.waitFor(() => expect(rows()).toEqual([TWO]));
    kept('Первый', '43');
    refuse();
    await vi.waitFor(() => expect(rows()).toEqual([ONE, TWO]));
    kept('Первый', '43');
  });

  it('stays when amounts are hidden in another tab, and has the amount again once they are shown', async () => {
    /* The filter leaves out the first account of the list, so another one stands open. */
    await open('/accounts', PHONE, [
      ACCOUNTS[0]!,
      { ...ACCOUNTS[1]!, balance: '900' },
      ACCOUNTS[2]!,
    ]);
    await from('150');
    await resize(WIDE);
    expect(name()).toBe('Второй');
    await type('4321');

    hidden.value = true;
    await flushPromises();
    expect(name()).toBe('Второй');
    hidden.value = false;
    await flushPromises();
    kept('Второй', '4321');
  });

  it.each([
    ['the first of the list', '/accounts'],
    ['the one that was chosen', `/accounts/${ONE}`],
  ])('keeps the balance typed for an account that is gone, and says so: %s', async (_, at) => {
    await open(at, WIDE);
    await type('4321');
    await elsewhere(without(ONE));
    kept('Первый', '4321');
    expect(body().get('[data-slot="quick-action-sheet"]').text()).toContain(
      ru.accounts.balance.accountGone,
    );
    expect(body().get('[data-slot="quick-action-confirm"]').attributes('disabled')).toBeDefined();

    await escape();
    await vi.waitFor(() => expect(typed().exists()).toBe(false));
    if (at === '/accounts') expect(name()).toBe('Второй');
    else expect(document.body.textContent).toContain(ru.readState.accountNotFound);
  });

  it('keeps a transfer from an account that is gone, for another one to be picked', async () => {
    await open('/accounts', WIDE);
    await type('777', 'transfer');
    await elsewhere(without(ONE));
    kept('Первый', '777');
    expect(get('transfer-form').text()).toContain(ru.transfers.accountGone);
  });

  it('closes on the same account once the balance is written, wherever the amount leaves it in the filter', async () => {
    await open('/accounts', WIDE, RICH);
    await from('150');
    const card = get('account-card').element;
    onRecord = () => {
      served = [{ ...RICH[0]!, balance: '43' }, ...RICH.slice(1)];
      return json(entryOf(ONE, { amount: '43' }), 201);
    };
    await type('43');
    await body().get('[data-slot="quick-action-confirm"]').trigger('click');
    await vi.waitFor(() => expect(typed().exists()).toBe(false));
    await flushPromises();
    expect(rows()).toEqual([TWO]);
    expect(get('account-card').element).toBe(card);
    expect(get('account-balance').text()).toContain('43');
  });
});

describe('two panes while amounts are hidden', () => {
  beforeEach(() => stillClock());

  it('are the same page for an account nobody wrote a balance for and for one written long ago', async () => {
    const page = async (first: string | null, entries: unknown[], at: string) => {
      await open(
        at,
        WIDE,
        [{ ...ACCOUNTS[0]!, balance: first }, ACCOUNTS[1]!, ACCOUNTS[2]!],
        json,
        () => entries,
      );
      const seen = wholePage();
      await get('account-record').trigger('click');
      await flushPromises();
      const sheet = wholePage();
      for (const w of mounted.splice(0)) w.unmount();
      document.body.innerHTML = '';
      return [seen, sheet];
    };
    const long = [entryOf(ONE, { recordedAt: '2025-01-10T10:00:00.000Z' })];
    for (const at of ['/accounts', `/accounts/${ONE}`]) {
      hidden.value = true;
      expect(await page(null, [], at)).toEqual(await page('100', long, at));
      /* And the observer sees the difference where there is one. */
      hidden.value = false;
      expect(await page(null, [], at)).not.toEqual(await page('100', long, at));
    }
  });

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
