import type { AccountDto, BudgetDto, SpendDto } from '@magermoney/contracts';
import { apiOf, json } from './income-mount.js';

/**
 * The world of the examples in docs/design/budget-spending.md: December 13 to January 12
 * after a close on December 12, four budgets in euros, today is December 30.
 */
export const spendId = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
export const [FOOD, OUT, TAXI, CLOTHES, CARD] = [70, 71, 72, 73, 90].map(spendId) as [
  string,
  string,
  string,
  string,
  string,
];

export const budgetDto = (id: string, name: string, monthlyLimit: string, over = {}): BudgetDto =>
  ({
    id,
    version: '1',
    name,
    icon: null,
    monthlyLimit,
    currency: 'EUR',
    activeFrom: '2026-01-01',
    activeTo: null,
    ...over,
  }) as BudgetDto;

export const BUDGETS = [
  budgetDto(TAXI, 'Такси', '60'),
  budgetDto(FOOD, 'Продукты', '500', { icon: '🛒' }),
  budgetDto(CLOTHES, 'Одежда', '100'),
  budgetDto(OUT, 'Рестораны', '300'),
];

export const spendDto = (n: number, over: Partial<SpendDto> = {}): SpendDto => {
  const day = over.spentOn ?? '2026-12-20';
  const at = `${day}T10:00:00.${String(n).padStart(6, '0')}Z`;
  const amount = over.amount ?? '10';
  return {
    id: spendId(n),
    version: '1',
    accountId: CARD,
    way: 'debit',
    amount,
    currency: 'EUR',
    accountAmount: amount,
    budgetId: null,
    budgetAmount: over.budgetId ? amount : null,
    spentOn: day,
    note: null,
    createdAt: at,
    knownAt: at,
    updatedAt: at,
    ...over,
  };
};

/** 282,40 of food, 163,77 of restaurants (one of them in dollars), 48,50 of taxi. */
export const SPENDS = [
  spendDto(1, {
    budgetId: OUT,
    amount: '45',
    currency: 'USD',
    accountAmount: '39.27',
    budgetAmount: '39.27',
    spentOn: '2026-12-29',
  }),
  spendDto(2, { budgetId: FOOD, amount: '82.40', way: 'balance', spentOn: '2026-12-26' }),
  spendDto(3, { budgetId: TAXI, amount: '48.50', spentOn: '2026-12-22' }),
  spendDto(4, { budgetId: OUT, amount: '124.50', spentOn: '2026-12-18' }),
  spendDto(5, { budgetId: FOOD, amount: '200', spentOn: '2026-12-14' }),
];

/** What the server says of the account they were taken from. */
export const cardDto = (over: Partial<AccountDto> = {}): AccountDto =>
  ({
    id: CARD,
    version: '1',
    name: 'Карта',
    bank: 'Тестовый банк',
    country: 'PT',
    currency: 'EUR',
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
    goalIds: [],
    hasSpends: true,
    balance: '1412.90',
    balanceRecordedAt: '2026-12-26T18:00:00.000Z',
    balanceDeclaredAt: '2026-12-26T18:00:00.000Z',
    firstBalance: { amount: '1412.90', createdAt: '2026-12-26T18:00:00.000Z' },
    current: { id: spendId(901), version: '1' },
    stated: { id: spendId(901), version: '1', amount: '1412.90', at: '2026-12-26T18:00:00.000Z' },
    ...over,
  }) as AccountDto;

/** December 12: 2 631,87 on the card, so 1 218,97 has gone by December 26. */
export const NOVEMBER = {
  id: spendId(950),
  month: '2026-11',
  kind: 'closed',
  takenOn: '2026-12-12',
  takenAt: '2026-12-12T12:00:00.000Z',
  plannedOutgoUsd: null,
  comment: null,
  balances: [{ accountId: CARD, amount: '2631.87', currency: 'EUR' }],
  rates: [{ base: 'EUR', valueInUsd: '1.25' }],
  totals: [],
};

/** A server with this world in it. A test changes the lists, and answers a path by itself. */
export function budgetWorld(over: Partial<ReturnType<typeof world>> = {}) {
  const now = { ...world(), ...over };
  const answer = (path: string, init?: RequestInit) => {
    const { pathname, searchParams: q } = new URL(path, 'http://api');
    const own = now.own(pathname, init, q);
    if (own) return own;
    if (init?.method && init.method !== 'GET') return undefined;
    if (pathname === '/accounts') return json(now.accounts);
    if (pathname === '/budgets') return json(now.budgets);
    if (pathname === '/snapshots') return json(now.snapshots);
    if (pathname === '/rates') return json(now.rates);
    if (pathname === '/spends') {
      const [of, from, after] = ['budgetId', 'from', 'knownAfter'].map((name) => q.get(name));
      const recent = (s: SpendDto) => !from || s.spentOn >= from || s.knownAt >= after!;
      return json({
        items: now.spends.filter((s) => recent(s) && (!of || (s.budgetId ?? 'none') === of)),
        next: null,
      });
    }
    return undefined;
  };
  return { now, fetch: apiOf(answer) };
}
const world = () => ({
  accounts: [cardDto()],
  budgets: [...BUDGETS],
  spends: [...SPENDS],
  snapshots: [NOVEMBER] as unknown[],
  rates: [{ base: 'EUR', quote: 'USD', value: '1.25', date: '2026-12-30', source: 'api' }],
  own: (() => undefined) as (
    path: string,
    init: RequestInit | undefined,
    query: URLSearchParams,
  ) => Response | Promise<Response> | undefined,
});
