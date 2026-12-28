import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DOMWrapper, type VueWrapper } from '@vue/test-utils';
import { QueryClient, onlineManager } from '@tanstack/vue-query';
import type { Component, Ref } from 'vue';
import { leaks } from '@magermoney/ui/test/leaks';
import en from '../src/locales/en.json';
import ru from '../src/locales/ru.json';
import { defaultQueryOptions } from '../src/app/query.js';
import { registerOfflineWrites } from '../src/app/offline-writes.js';
import { clearClientCaches } from '../src/shared/cache/client-caches.js';
import AccountDetailPage from '../src/modules/accounts/ui/AccountDetailPage.vue';
import RecordBalanceSheet from '../src/modules/accounts/ui/RecordBalanceSheet.vue';
import AssetPage from '../src/modules/assets/ui/AssetPage.vue';
import BudgetFormPage from '../src/modules/budgets/ui/BudgetFormPage.vue';
import ExpenseFormPage from '../src/modules/expenses/ui/ExpenseFormPage.vue';
import GoalPage from '../src/modules/goals/ui/GoalPage.vue';
import IncomeSourcePage from '../src/modules/income/ui/IncomeSourcePage.vue';
import InflowSheet from '../src/modules/income/ui/InflowSheet.vue';
import RatesPage from '../src/modules/rates/ui/RatesPage.vue';
import TransferSheet from '../src/modules/transfers/ui/TransferSheet.vue';
import './fixtures/change-question.js';
import { amountsSwitch, settled, stillClock, wholePage } from './fixtures/hidden-amounts.js';
import { inflowDto, sourceDto } from './fixtures/income.js';
import { acc, apiOf, json, mountAt } from './fixtures/income-mount.js';
import { versionedServer } from './fixtures/versioned-server.js';

/**
 * Every record with an amount, on the screen it is deleted from (TASK-175). It said 200
 * when the person asked to delete it, and 777 on another device before they answered.
 */

const { toast } = vi.hoisted(() => {
  const say = vi.fn();
  return { toast: Object.assign(say, { error: say, success: say, dismiss: vi.fn() }) };
});
vi.mock('@magermoney/ui', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@magermoney/ui')>();
  return { ...actual, useToast: () => ({ toast }) };
});

const ID = '11111111-1111-4111-8111-111111111111';
const A = '33333333-3333-4333-8333-333333333333';
const B = '66666666-6666-4666-8666-666666666666';
const CATEGORY = '77777777-7777-4777-8777-777777777777';

const mark = { icon: null, color: null };
const goal = {
  ...mark,
  id: ID,
  name: 'Машина',
  targetAmount: '200',
  currency: 'USD',
  targetDate: '2027-03-01',
  achievedAt: null,
  archivedAt: null,
  sortOrder: 0,
};
const asset = {
  ...mark,
  id: ID,
  name: 'Гараж',
  currency: 'USD',
  countsInTotal: true,
  acquiredOn: null,
  purchasePrice: null,
  archivedAt: null,
  value: '200',
  valuedOn: '2026-09-01',
};
const expense = {
  id: ID,
  categoryId: CATEGORY,
  name: 'Интернет',
  amount: '200',
  currency: 'USD',
  period: 'monthly',
  billingDay: null,
  billingMonth: null,
  isEssential: false,
  activeFrom: '2026-01-01',
  activeTo: null,
};
const budget = {
  id: ID,
  name: 'Продукты',
  monthlyLimit: '200',
  currency: 'USD',
  categoryId: null,
  activeFrom: '2026-01-01',
  activeTo: null,
  ...mark,
};
const entry = {
  id: ID,
  accountId: A,
  amount: '200',
  recordedAt: '2026-09-11T10:00:00.000Z',
  origin: 'manual',
  transferId: null,
  inflowId: null,
  note: null,
};
const transfer = {
  id: ID,
  fromAccountId: A,
  toAccountId: B,
  amountSent: '200',
  amountReceived: '200',
  occurredAt: '2026-09-11T10:00:00.000Z',
  note: null,
  realisedRate: null,
  fee: '0',
};

interface Kind {
  name: string;
  component: Component;
  at: string;
  /** Where it is changed and deleted. */
  path: string;
  row: Record<string, unknown>;
  /** The list it is read from; a sheet is given it. */
  list?: string;
  props?: (seen: object) => object;
  field: string;
  /** The button that asks, unless there is none of its own. */
  button: string;
  question: string;
  /** What the question names it by, besides the amount. */
  knownBy: string[];
}
const KINDS: Kind[] = [
  {
    name: 'a balance',
    component: RecordBalanceSheet,
    at: '/',
    path: `/balances/${ID}`,
    row: entry,
    props: (seen) => ({ open: true, accountId: A, entry: seen }),
    field: 'amount',
    button: 'balance-delete',
    question: 'balance-delete',
    knownBy: ['Acc USD', '11 сентября'],
  },
  {
    name: 'a transfer',
    component: TransferSheet,
    at: '/',
    path: `/transfers/${ID}`,
    row: transfer,
    props: (seen) => ({ open: true, transfer: seen }),
    field: 'amountSent',
    button: 'transfer-delete',
    question: 'transfer-delete',
    knownBy: ['Acc USD', 'Second', '11 сентября'],
  },
  {
    name: 'an inflow',
    component: InflowSheet,
    at: '/',
    path: `/inflows/${ID}`,
    row: { ...inflowDto, id: ID, amount: '200', accountId: A, creditedAmount: '200' },
    props: (seen) => ({ open: true, inflow: seen }),
    field: 'amount',
    button: 'inflow-delete',
    question: 'inflow-delete',
    knownBy: ['Salary', 'Acc USD', '10 сентября'],
  },
  {
    name: 'an expense',
    component: ExpenseFormPage,
    at: `/plan/expenses/${ID}/edit`,
    path: `/expenses/${ID}`,
    row: expense,
    list: '/expenses',
    field: 'amount',
    button: 'expense-delete',
    question: 'expense-delete',
    knownBy: ['Интернет'],
  },
  {
    name: 'a budget',
    component: BudgetFormPage,
    at: `/plan/budgets/${ID}/edit`,
    path: `/budgets/${ID}`,
    row: budget,
    list: '/budgets',
    field: 'monthlyLimit',
    button: 'budget-delete',
    question: 'budget-delete',
    knownBy: ['Продукты'],
  },
  {
    name: 'an income source',
    component: IncomeSourcePage,
    at: `/plan/income/${ID}`,
    path: `/income-sources/${ID}`,
    row: { ...sourceDto, id: ID, grossAmount: '200' },
    list: '/income-sources',
    field: 'grossAmount',
    button: 'source-delete',
    question: 'source-delete',
    knownBy: ['Salary'],
  },
  {
    name: 'a goal',
    component: GoalPage,
    at: `/goals/${ID}`,
    path: `/goals/${ID}`,
    row: goal,
    list: '/goals',
    field: 'targetAmount',
    button: 'goal-delete',
    question: 'goal-delete',
    knownBy: ['Машина', '1 марта'],
  },
  {
    name: 'an asset',
    component: AssetPage,
    at: `/assets/${ID}`,
    path: `/assets/${ID}`,
    row: asset,
    list: '/assets',
    field: 'value',
    button: 'asset-delete',
    question: 'asset-delete',
    knownBy: ['Гараж', '1 сентября'],
  },
  {
    name: 'a valuation',
    component: AssetPage,
    at: `/assets/${ID}`,
    path: `/valuations/${B}`,
    row: { id: B, assetId: ID, value: '200', valuedOn: '2026-08-01' },
    list: `/assets/${ID}/valuations`,
    field: 'value',
    button: `valuation-remove-${B}`,
    question: 'valuation-remove',
    knownBy: ['1 августа'],
  },
  {
    name: 'an account',
    component: AccountDetailPage,
    at: `/accounts/${A}`,
    path: `/accounts/${A}`,
    row: acc(A, 'USD', { name: 'Копилка', balance: '200' }),
    list: '/accounts',
    props: () => ({ accountId: A }),
    field: 'balance',
    button: 'account-menu',
    question: 'account-delete',
    knownBy: ['Копилка'],
  },
];

const page = () => new DOMWrapper(document.body);
const at = (id: string) => page().get(`[data-testid="${id}"]`);
const has = (id: string) => page().find(`[data-testid="${id}"]`).exists();
const words = (id: string) => at(id).text().replace(/\s/g, ' ');
const settle = async () => {
  for (let i = 0; i < 4; i++) await settled();
};
const press = async (id: string) => {
  await at(id).trigger('click');
  await settle();
};

const clients: QueryClient[] = [];
let mounted: VueWrapper | undefined;
let hidden: Ref<boolean>;
const ask = vi.fn();

type Server = ReturnType<typeof versionedServer>;
/** `old` is an API from before versions: its records do not have one. */
async function open(kind: Kind, over: object = {}, locale: 'ru' | 'en' = 'ru', old = false) {
  const server = versionedServer({ [kind.path]: { ...kind.row, ...over } });
  const row = () => {
    const { version, ...plain } = server.row(kind.path)!;
    return old ? plain : { ...plain, version };
  };
  const reads = apiOf((path) => {
    if (kind.list && path.split('?')[0] === kind.list)
      return json(server.has(kind.path) ? [row()] : []);
    if (path === '/accounts') return json([acc(A, 'USD'), acc(B, 'USD', { name: 'Second' })]);
    if (path === '/income-sources') return json([sourceDto]);
    if (path === '/assets') return json([asset]);
    if (path === '/expense-categories')
      return json([{ id: CATEGORY, name: 'Дом', ...mark, sortOrder: 0 }]);
    return undefined;
  });
  const client = new QueryClient({
    defaultOptions: {
      ...defaultQueryOptions,
      mutations: { ...defaultQueryOptions.mutations, retryDelay: 0 },
    },
  });
  client.mount();
  clients.push(client);
  const fetch = async (path: string, init?: RequestInit) => {
    if (!onlineManager.isOnline()) throw new TypeError('Failed to fetch');
    return init?.method && init.method !== 'GET' ? server.edit(path, init) : reads(path, init);
  };
  registerOfflineWrites(client, { fetch }, () => null);
  const { wrapper } = await mountAt(
    kind.component,
    kind.at,
    fetch,
    { props: kind.props?.(row()) } as never,
    false,
    client,
    locale,
  );
  mounted = wrapper as unknown as VueWrapper;
  await settle();
  return server;
}
/** Asks to delete it, as far as the question. */
async function asked(kind: Kind) {
  if (kind.button !== 'account-menu') return press(kind.button);
  await at(kind.button).trigger('keydown', { key: 'Enter' });
  await settle();
  const items = [...document.querySelectorAll<HTMLElement>('[data-slot="dropdown-menu-item"]')];
  items.at(-1)!.click();
  await settle();
}
const gone = (server: Server, kind: Kind) =>
  !server.has(kind.path) || server.row(kind.path)!.archivedAt != null;

beforeEach(async () => {
  await clearClientCaches();
  hidden = amountsSwitch(false, ask);
});
afterEach(() => {
  mounted?.unmount();
  mounted = undefined;
  for (const client of clients.splice(0)) client.unmount();
  onlineManager.setOnline(true);
  toast.mockClear();
  ask.mockClear();
  amountsSwitch();
  document.body.innerHTML = '';
});

describe.each(KINDS)('deleting $name', (kind) => {
  const { field, question, knownBy } = kind;
  const changed = async (now = '777', was = '200') => {
    const server = await open(kind, { [field]: was });
    await asked(kind);
    server.elsewhere(kind.path, { [field]: now });
    await press(`${question}-confirm`);
    return server;
  };

  it('names what goes, and asks once', async () => {
    const server = await open(kind);
    await asked(kind);
    expect(words('delete-record')).toContain('200');
    for (const word of knownBy) expect(words(`${question}-question`)).toContain(word);
    expect(has('delete-changed')).toBe(false);
    expect(server.landed).toEqual([]);
    const seen = server.row(kind.path)!.version;

    await press(`${question}-confirm`);
    expect(server.landed.map((l) => l.version)).toEqual([seen]);
    expect(gone(server, kind)).toBe(true);
    expect(has(`${question}-question`)).toBe(false);
  });

  it('leaves one changed elsewhere, and asks again over what it is now', async () => {
    const server = await changed();
    expect(gone(server, kind)).toBe(false);
    expect(server.row(kind.path)).toMatchObject({ [field]: '777' });
    expect(words('delete-changed')).toBe(ru.form.changed.beforeDelete);
    expect(words('delete-record')).toContain('777');
    expect(words('delete-was')).toMatch(/^Было .*200/);
    /* Said once: a toast would lie over the question. */
    expect(toast).not.toHaveBeenCalled();
  });

  it('deletes it once they have seen that and said so again', async () => {
    const server = await changed();
    await press(`${question}-confirm`);
    expect(gone(server, kind)).toBe(true);
    expect(server.landed).toHaveLength(2);
    expect(has(`${question}-question`)).toBe(false);
  });

  it('keeps it when they change their mind', async () => {
    const server = await changed();
    await press(`${question}-cancel`);
    expect(gone(server, kind)).toBe(false);
    expect(server.landed).toHaveLength(1);
    expect(has(`${question}-question`)).toBe(false);
  });

  it('asks nothing when it was only written once more as it was', async () => {
    const server = await changed('200');
    expect(gone(server, kind)).toBe(true);
    expect(has(`${question}-question`)).toBe(false);
  });

  it('takes one that is not there any more as deleted: an answer was lost', async () => {
    const server = await open(kind);
    await asked(kind);
    server.lose();
    await press(`${question}-confirm`);
    await vi.waitFor(() => expect(server.landed).toHaveLength(2));
    await settle();
    expect(gone(server, kind)).toBe(true);
    expect(has(`${question}-question`)).toBe(false);
    expect(
      toast.mock.calls.map(([text]) => (typeof text === 'function' ? text() : text)),
    ).not.toContain(ru.errors.deleteChanged);
  });

  it('sends no version to a server that has none', async () => {
    const server = await open(kind, {}, 'ru', true);
    await asked(kind);
    await press(`${question}-confirm`);
    expect(server.landed.map((l) => l.version)).toEqual([null]);
    expect(gone(server, kind)).toBe(true);
  });

  it('does not ask while amounts are hidden, and shows none of them if they are hidden meanwhile', async () => {
    stillClock(new Date('2026-09-20T10:00:00.000Z'));
    await open(kind);
    hidden.value = true;
    await settle();
    await asked(kind);
    expect(ask).toHaveBeenCalledTimes(1);
    expect(has(`${question}-question`)).toBe(false);
    mounted!.unmount();
    document.body.innerHTML = '';
    ask.mockClear();
    hidden.value = false;

    const pages: string[] = [];
    for (const [now, was] of [
      ['7654321', '8642097'],
      ['12', '8642097'],
    ] as const) {
      const server = await changed(now, was);
      hidden.value = true;
      await settle();
      expect(leaks(document, ['7654321', '8642097'])).toEqual([]);
      pages.push(wholePage());
      await press(`${question}-confirm`);
      expect(ask).toHaveBeenCalled();
      expect(gone(server, kind)).toBe(false);
      mounted!.unmount();
      document.body.innerHTML = '';
      hidden.value = false;
      ask.mockClear();
    }
    expect(pages[1]).toBe(pages[0]);
  });

  it('is asked about in English as well', async () => {
    const server = await open(kind, {}, 'en');
    await asked(kind);
    server.elsewhere(kind.path, { [field]: '777' });
    await press(`${question}-confirm`);
    expect(words('delete-changed')).toBe(en.form.changed.beforeDelete);
    expect(words('delete-was')).toMatch(/^Was .*200/);
  });
});
/** «Цвет суммы» of `docs/design/direction.md`: as in the row it is deleted from. */
const FLOWS: Readonly<Record<string, readonly [sign: string, colour: string]>> = {
  'an inflow': ['+', 'text-inflow'],
  'an income source': ['+', 'text-inflow'],
  'an expense': ['−', 'text-outflow'],
};
it.each(KINDS)('$name is asked about in the sign and the colour of its row', async (kind) => {
  const [sign, colour] = FLOWS[kind.name] ?? ['', ''];
  const server = await open(kind);
  await asked(kind);
  server.elsewhere(kind.path, { [kind.field]: '777' });
  await press(`${kind.question}-confirm`);
  const amounts = page()
    .findAll('[data-testid="delete-record"] dd > span:not([data-testid])')
    .map((el) => ({ said: el.text().replace(/[^+−]/g, ''), of: el.attributes('class') ?? '' }));
  expect(amounts[0]).toEqual({ said: sign, of: colour });
  /* What it was is a grey line, and stays one. */
  const was = at('delete-was').get('span');
  expect(was.text().replace(/[^+−]/g, '')).toBe(sign);
  expect(was.attributes('class') ?? '').toBe('');

  hidden.value = true;
  await settle();
  expect(at('delete-record').html()).not.toMatch(/text-(in|out)flow/);
  expect(words('delete-record')).not.toMatch(/[+−]/);
});
describe.each(KINDS.filter(({ name }) => ['a goal', 'an asset'].includes(name)))(
  '$name is deleted by putting it in the archive',
  (kind) => {
    it('and one that is there already is deleted: nothing is asked', async () => {
      const server = await open(kind);
      await asked(kind);
      server.elsewhere(kind.path, { archivedAt: '2026-09-18T00:00:00.000Z' });
      await press(`${kind.question}-confirm`);
      expect(server.landed.map((l) => l.status)).toEqual([200]);
      expect(has(`${kind.question}-question`)).toBe(false);
      expect(toast).toHaveBeenCalledTimes(1);
    });
  },
);

/** It is one number, typed again in a moment: nothing is asked until somebody has changed it. */
describe('a rate set by hand', () => {
  const kind: Kind = {
    name: 'a rate',
    component: RatesPage,
    at: '/settings/rates',
    path: '/rates/manual?base=EUR&date=2026-09-17',
    row: { base: 'EUR', quote: 'USD', value: '1.2', date: '2026-09-17', source: 'manual' },
    list: '/rates',
    field: 'value',
    button: 'rate-remove-EUR',
    question: 'rate-remove',
    knownBy: ['EUR'],
  };

  it('goes at once when it is as they saw it', async () => {
    const server = await open(kind);
    await press(kind.button);
    expect(server.has(kind.path)).toBe(false);
    expect(has('rate-remove-question')).toBe(false);
  });

  it('stays when it was changed elsewhere, and goes once they have seen the other one', async () => {
    const server = await open(kind);
    server.elsewhere(kind.path, { value: '1.7' });
    await press(kind.button);
    expect(server.row(kind.path)).toMatchObject({ value: '1.7' });
    expect(words('rate-remove-question')).toContain('EUR');
    expect(words('delete-record')).toContain('1,7');
    expect(words('delete-record')).toContain('17 сентября');
    expect(words('delete-was')).toContain('1,2');
    await press('rate-remove-confirm');
    expect(server.has(kind.path)).toBe(false);
    expect(has('rate-remove-question')).toBe(false);
  });

  it('says its day as the language does', async () => {
    const server = await open(kind, {}, 'en');
    server.elsewhere(kind.path, { value: '1.7' });
    await press(kind.button);
    expect(words('delete-record')).toMatch(/Sep 17/);
    expect(words('delete-record')).not.toContain('2026-09-17');
  });
});
