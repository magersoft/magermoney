/**
 * Synthetic months for the close flow and Итоги: September imported from the
 * sheet, October closed in the app. Amounts are made up and round, so each
 * expected figure can be worked out by hand in the test that asserts it.
 */
import { acc, cur, json, profile, type Fetch } from './income-mount.js';

export const ACC_USD = 'a1111111-1111-4111-8111-111111111111';
export const ACC_EUR = 'a2222222-2222-4222-8222-222222222222';
export const ACC_OLD = 'a3333333-3333-4333-8333-333333333333';
export const SEPTEMBER_ID = 'b1111111-1111-4111-8111-111111111111';
export const OCTOBER_ID = 'b2222222-2222-4222-8222-222222222222';
export const NOVEMBER_ID = 'b3333333-3333-4333-8333-333333333333';
export const SOURCE = 'c1111111-1111-4111-8111-111111111111';

/** The last month the sheet holds, written down on 12 October. */
export const septemberLegacy = {
  id: SEPTEMBER_ID,
  month: '2026-09',
  kind: 'legacy',
  takenOn: '2026-10-12',
  plannedOutgoUsd: null,
  comment: 'Из таблицы',
  balances: [],
  rates: [],
  totals: [
    { currency: 'USD', amount: '10000' },
    { currency: 'EUR', amount: '9000' },
    { currency: 'RUB', amount: '900000' },
  ],
};

/** The cut-over month, closed on 11 November: 9500 USD and 1000 EUR at 1.2 = 10 700 USD. */
export const octoberClosed = {
  id: OCTOBER_ID,
  month: '2026-10',
  kind: 'closed',
  takenOn: '2026-11-11',
  takenAt: '2026-11-11T12:00:00.000Z',
  plannedOutgoUsd: '1500',
  comment: 'Отпуск',
  balances: [
    { accountId: ACC_USD, amount: '9500', currency: 'USD' },
    { accountId: ACC_EUR, amount: '1000', currency: 'EUR' },
  ],
  rates: [
    { base: 'EUR', valueInUsd: '1.2' },
    { base: 'RUB', valueInUsd: '0.01' },
  ],
  totals: [],
};

/** November, closed on 8 December. */
export const novemberClosed = {
  ...octoberClosed,
  id: NOVEMBER_ID,
  month: '2026-11',
  takenOn: '2026-12-08',
  takenAt: '2026-12-08T12:00:00.000Z',
  comment: 'Ноябрь',
};

export const source = {
  id: SOURCE,
  name: 'Salary',
  grossAmount: '3000',
  currency: 'USD',
  taxRate: '0',
  commissionRate: '0',
  payDays: [5],
  isPrimary: true,
  activeFrom: '2026-01-01',
  activeTo: null,
  defaultAccountId: null,
  netMonthly: '3000',
};

export const inflow = (id: string, receivedOn: string, amount: string, currency = 'USD') => ({
  id,
  incomeSourceId: SOURCE,
  amount,
  currency,
  receivedOn,
  createdAt: `${receivedOn}T10:00:00.000Z`,
  realisedRateToUsd: null,
  accountId: null,
  creditedAmount: null,
  realisedRate: null,
  note: null,
});

/** Today's accounts: both moved since October, and one archived that the close leaves out. */
export const accountsNow = [
  acc(ACC_USD, 'USD', {
    name: 'Main',
    balance: '10000',
    balanceRecordedAt: '2026-12-10T09:00:00.000Z',
  }),
  acc(ACC_EUR, 'EUR', {
    name: 'Euro savings',
    balance: '1100',
    balanceRecordedAt: '2026-11-02T09:00:00.000Z',
    sortOrder: 1,
  }),
  acc(ACC_OLD, 'USD', {
    name: 'Old card',
    balance: '0',
    archivedAt: '2026-06-01T00:00:00.000Z',
    sortOrder: 2,
  }),
];

/** Today's rates: EUR has moved from October's 1.2. */
export const ratesToday = [
  { base: 'EUR', quote: 'USD', value: '1.25', date: '2026-12-15', source: 'api' },
  { base: 'RUB', quote: 'USD', value: '0.01', date: '2026-12-15', source: 'api' },
];

export const budget = {
  id: 'd1111111-1111-4111-8111-111111111111',
  name: 'Groceries',
  icon: null,
  monthlyLimit: '500',
  currency: 'USD',
  activeFrom: '2026-01-01',
  activeTo: null,
};

export const expense = {
  id: 'e1111111-1111-4111-8111-111111111111',
  categoryId: 'e2222222-2222-4222-8222-222222222222',
  name: 'Rent',
  amount: '100',
  currency: 'EUR',
  period: 'monthly',
  billingDay: 5,
  billingMonth: null,
  isEssential: true,
  activeFrom: '2026-01-01',
  activeTo: null,
};

/** A profile that shows USD by default and offers EUR and GBP beside it. */
export const usdProfile = {
  ...profile,
  defaultCurrency: 'USD',
  reportingCurrencies: ['USD', 'EUR', 'GBP'],
};

export interface CloseData {
  snapshots: unknown[];
  accounts?: unknown[];
  inflows?: unknown[];
  rates?: unknown[];
  history?: unknown[];
  budgets?: unknown[];
  expenses?: unknown[];
  sources?: unknown[];
}

/**
 * The API the close flow talks to. `routes` answers first, so a test can fail
 * or hold one request; every request is recorded with its method and headers.
 */
export function closeApi(
  data: CloseData,
  routes: (path: string, init?: RequestInit) => Response | Promise<Response> | undefined = () =>
    undefined,
) {
  const calls: { path: string; method: string; headers: Headers; body: unknown }[] = [];
  const fetch: Fetch = async (path, init) => {
    calls.push({
      path,
      method: init?.method ?? 'GET',
      headers: new Headers(init?.headers),
      body: typeof init?.body === 'string' ? JSON.parse(init.body) : undefined,
    });
    const own = await routes(path, init);
    if (own) return own;
    if (path === '/me') return json(usdProfile);
    if (path === '/me/currencies') return json([cur('USD'), cur('EUR'), cur('RUB'), cur('GBP')]);
    if (path === '/snapshots') return json(data.snapshots);
    if (path === '/accounts') return json(data.accounts ?? accountsNow);
    if (path.startsWith('/rates/history')) return json(data.history ?? ratesToday);
    if (path.startsWith('/rates')) return json(data.rates ?? ratesToday);
    if (path.startsWith('/inflows')) return json(data.inflows ?? []);
    if (path.startsWith('/income-sources')) return json(data.sources ?? [source]);
    if (path === '/budgets') return json(data.budgets ?? []);
    if (path === '/expenses') return json(data.expenses ?? []);
    return json([]);
  };
  return { fetch, calls };
}

/**
 * A person who holds euros and roubles and plans in them: 500 EUR of groceries
 * and 100 EUR of rent, October closed with the plan of 720 USD at 1.2. With the
 * dollar on their list or without it (TASK-147).
 */
export const euroPerson = {
  snapshots: [
    {
      ...octoberClosed,
      id: 'b4444444-4444-4444-8444-444444444444',
      month: '2026-09',
      takenOn: '2026-10-11',
      balances: [{ accountId: ACC_EUR, amount: '900', currency: 'EUR' }],
    },
    {
      ...octoberClosed,
      plannedOutgoUsd: '720',
      balances: [{ accountId: ACC_EUR, amount: '1000', currency: 'EUR' }],
    },
  ],
  accounts: [acc(ACC_EUR, 'EUR', { name: 'Euro savings', balance: '1100' })],
  budgets: [{ ...budget, currency: 'EUR' }],
  expenses: [expense],
} satisfies CloseData;
export const listOf =
  (...codes: string[]) =>
  (path: string) =>
    path === '/me'
      ? json({ ...profile, defaultCurrency: 'EUR', reportingCurrencies: ['EUR', 'RUB'] })
      : path === '/me/currencies'
        ? json(codes.map((code) => cur(code)))
        : undefined;
