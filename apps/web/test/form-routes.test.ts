import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DOMWrapper, flushPromises, mount, type VueWrapper } from '@vue/test-utils';
import { QueryClient, VueQueryPlugin } from '@tanstack/vue-query';
import { createPinia } from 'pinia';
import { h } from 'vue';
import { createI18n } from 'vue-i18n';
import { createMemoryHistory, createRouter, RouterView } from 'vue-router';
import en from '../src/locales/en.json';
import ru from '../src/locales/ru.json';
import { ruPlural } from '../src/app/i18n.js';
import { routes } from '../src/app/router.js';
import { UnsavedNotice } from '../src/modules/unsaved/index.js';
import { UPDATE_ACCOUNT_KEY } from '../src/modules/accounts/offline.js';
import { resetDisplayCurrency } from '../src/modules/rates/application/use-display-currency.js';
import { API_KEY, OWNER_KEY } from '../src/shared/api/use-api.js';
import { UNSAVED_KEY, unsavedWrites, type UnsavedWrite } from '../src/shared/api/unsaved-writes.js';
import AppShell from '../src/shared/layout/AppShell.vue';
import { sourceDto } from './fixtures/income.js';
import { acc, apiOf, json, type Fetch } from './fixtures/income-mount.js';

/**
 * The forms under the app's own routes. `/…/new` and `/…/:id/edit` are one
 * component, and a router keeps a component between two addresses it has: what
 * was typed for one record would stand in the form of another, and the form
 * would go on as if it had been saved already.
 */

vi.mock('@magermoney/ui', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@magermoney/ui')>();
  const toast = Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn() });
  return { ...actual, useToast: () => ({ toast }) };
});

const OWNER = '99999999-9999-4999-8999-999999999999';
const A = '11111111-1111-4111-8111-111111111111';
const B = '22222222-2222-4222-8222-222222222222';
const HOME = '33333333-3333-4333-8333-333333333333';
const thing = { icon: null, color: null, archivedAt: null, currency: 'USD' };
const period = { activeFrom: '2026-01-01', activeTo: null };

interface Form {
  thing: string;
  list: string;
  path: string;
  row: object;
  name: string;
  /** A field besides the name, what the record has there and what is typed over it. */
  field: string;
  key: string;
  has: string;
  typed: string;
}
const amount = { has: '100', typed: '777' };
const FORMS: Form[] = [
  {
    thing: 'an account',
    list: '/accounts',
    path: '/accounts',
    row: acc(A, 'USD', { bank: 'Свой', balance: null, balanceRecordedAt: null }),
    name: 'form-name',
    field: 'form-bank',
    key: 'bank',
    has: 'Свой',
    typed: 'Чужой',
  },
  {
    thing: 'an income source',
    list: '/income-sources',
    path: '/plan/income',
    row: { ...sourceDto, grossAmount: '100', currency: 'USD' },
    name: 'source-name',
    field: 'source-gross',
    key: 'grossAmount',
    ...amount,
  },
  {
    thing: 'an expense',
    list: '/expenses',
    path: '/plan/expenses',
    row: {
      ...{ ...period, categoryId: HOME, amount: '100', currency: 'USD', period: 'monthly' },
      ...{ billingDay: 5, billingMonth: null, isEssential: false },
    },
    name: 'expense-name',
    field: 'expense-amount',
    key: 'amount',
    ...amount,
  },
  {
    thing: 'a budget',
    list: '/budgets',
    path: '/plan/budgets',
    row: { ...period, icon: null, monthlyLimit: '100', currency: 'USD' },
    name: 'budget-name',
    field: 'budget-limit',
    key: 'monthlyLimit',
    ...amount,
  },
  {
    thing: 'a goal',
    list: '/goals',
    path: '/goals',
    row: { ...thing, targetAmount: '100', targetDate: null, achievedAt: null, sortOrder: 0 },
    name: 'goal-name',
    field: 'goal-target',
    key: 'targetAmount',
    ...amount,
  },
  {
    thing: 'an asset',
    list: '/assets',
    path: '/assets',
    row: {
      ...{ ...thing, countsInTotal: true, acquiredOn: null, purchasePrice: '100' },
      ...{ value: null, valuedOn: null },
    },
    name: 'asset-name',
    field: 'asset-price',
    key: 'purchasePrice',
    ...amount,
  },
];

const page = () => new DOMWrapper(document.body);
const has = (id: string) => page().find(`[data-testid="${id}"]`).exists();
const control = (id: string) => page().get(`[data-testid="${id}"]`).get('input');
const valueOf = (id: string) => (control(id).element as HTMLInputElement).value;
const settle = async () => {
  for (let i = 0; i < 12; i++) await flushPromises();
};
const press = async (id: string) => {
  await page().get(`[data-testid="${id}"]`).trigger('click');
  await settle();
};
const submit = async () => {
  await page().get('form').trigger('submit');
  await settle();
};

let mounted: VueWrapper | undefined;
/** The app as it stands, with the notice of refused writes over its screens. */
async function openApp(form: Form, at: string, unsaved: UnsavedWrite[] = []) {
  const rows = [
    { ...form.row, id: A, name: 'Первое' },
    { ...form.row, id: B, name: 'Второе' },
  ];
  const writes: { id: string; body: Record<string, unknown> }[] = [];
  const reads = apiOf((path) => {
    if (path.split('?')[0] === form.list) return json(rows);
    if (path.startsWith('/expense-categories'))
      return json([{ ...thing, id: HOME, name: 'Жильё', sortOrder: 0 }]);
    return undefined;
  });
  const fetch: Fetch = async (path, init) => {
    if (init?.method !== 'PATCH') return reads(path, init);
    const id = path.split('/').at(-1)!;
    const body = JSON.parse(String(init.body)) as Record<string, unknown>;
    writes.push({ id, body });
    const row = rows.find((r) => r.id === id)!;
    return json(Object.assign(row, body));
  };
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  client.setQueryData(UNSAVED_KEY, unsaved);
  const router = createRouter({ history: createMemoryHistory(), routes });
  await router.push(at);
  await router.isReady();
  mounted = mount(AppShell, {
    slots: { notice: () => h(UnsavedNotice), default: () => h(RouterView) },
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
      provide: {
        [API_KEY as unknown as string]: { fetch },
        [OWNER_KEY as unknown as string]: () => OWNER,
      },
    },
    attachTo: document.body,
  });
  await settle();
  /* Its chunk is read from the disk the first time. */
  await vi.waitFor(() => expect(page().find('main h1').exists()).toBe(true), 4000);
  await settle();
  const go = async (to: string) => {
    void router.push(to);
    await settle();
    if (has('form-leave')) await press('form-leave');
  };
  return { router, writes, client, go };
}

beforeEach(() => resetDisplayCurrency());
afterEach(() => {
  mounted?.unmount();
  mounted = undefined;
  document.body.innerHTML = '';
});

describe.each(FORMS)('the form of $thing opened over another one', (form) => {
  const edit = (id: string) => `${form.path}/${id}/edit`;

  /** Nothing of the form before it is here, and saving works as it does on a fresh one. */
  async function isItsOwn({ router, writes }: Awaited<ReturnType<typeof openApp>>) {
    expect(router.currentRoute.value.path).toBe(edit(B));
    expect([valueOf(form.name), valueOf(form.field)]).toEqual(['Второе', form.has]);
    await control(form.name).setValue('Новое имя');
    await submit();
    expect(writes.at(-1)).toEqual({ id: B, body: { name: 'Новое имя' } });
    /* The screen it goes to may still be on its way from the disk. */
    await vi.waitFor(() => expect(router.currentRoute.value.path).not.toBe(edit(B)), 4000);
  }

  it('holds nothing of the record that was being changed', async () => {
    const app = await openApp(form, edit(A));
    await control(form.field).setValue(form.typed);
    await app.go(edit(B));
    await isItsOwn(app);
    expect(app.writes).toHaveLength(1);
  });

  it('holds nothing of the new record that was being written', async () => {
    const app = await openApp(form, `${form.path}/new`);
    /* A new budget is written in the wizard, which has no such field. */
    if (has(form.field)) await control(form.field).setValue(form.typed);
    await app.go(edit(B));
    await isItsOwn(app);
  });

  it('is new again after a record was being changed', async () => {
    const app = await openApp(form, edit(A));
    await control(form.field).setValue(form.typed);
    await app.go(`${form.path}/new`);
    expect(app.router.currentRoute.value.path).toBe(`${form.path}/new`);
    if (has(form.name)) expect([valueOf(form.name), valueOf(form.field)]).toEqual(['', '']);
    expect(app.writes).toEqual([]);
  });
});

describe('«Поправить» over a started form', () => {
  const form = FORMS[0]!;
  const refused: UnsavedWrite = {
    id: 'w-edit',
    mutationKey: [...UPDATE_ACCOUNT_KEY],
    variables: { ownerId: OWNER, id: B, input: { name: 'Отклонённое' } },
    status: 409,
    code: 'account_has_history',
    madeAt: 1,
    refusedAt: 2,
  };
  it('opens an edit that never touched the name', async () => {
    const bankOnly = {
      ...refused,
      variables: { ownerId: OWNER, id: B, input: { bank: 'Отклонённый', country: 7 } },
    };
    const { router, writes, client } = await openApp(form, `/accounts/${A}/edit`, [bankOnly]);
    await press('unsaved-notice');
    await press('unsaved-fix-w-edit');
    /* What cannot be read is left as the account has it, and does not take the rest with it. */
    expect([valueOf(form.name), valueOf(form.field)]).toEqual(['Второе', 'Отклонённый']);
    await control(form.field).setValue('Принятый');
    await submit();
    expect(writes).toEqual([{ id: B, body: { bank: 'Принятый' } }]);
    expect(unsavedWrites(client)).toEqual([]);
    expect(router.currentRoute.value.path).toBe(`/accounts/${B}`);
  });

  it.each(['/accounts/new', `/accounts/${A}/edit`])('from %s', async (from) => {
    const { router, writes, client } = await openApp(form, from, [refused]);
    await control(form.field).setValue(form.typed);
    await press('unsaved-notice');
    await press('unsaved-fix-w-edit');
    await press('form-leave');
    expect(router.currentRoute.value.path).toBe(`/accounts/${B}/edit`);
    expect([valueOf(form.name), valueOf(form.field)]).toEqual(['Отклонённое', form.has]);
    await submit();
    expect(writes).toEqual([{ id: B, body: { name: 'Отклонённое' } }]);
    expect(unsavedWrites(client)).toEqual([]);
    expect(router.currentRoute.value.path).toBe(`/accounts/${B}`);
  });
});
