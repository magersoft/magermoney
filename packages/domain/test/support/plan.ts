import {
  CurrencyRegistry,
  Decimal,
  Money,
  RateTable,
  type Asset,
  type Budget,
  type ClosedSnapshot,
  type DatedAccount,
  type Expense,
  type IncomeSource,
  type Inflow,
  type LegacySnapshot,
  type OwnTransfer,
  type Rate,
} from '../../src/index.js';

/** Invented records for the tests of the Plan period. November is closed on 10 December. */
export const reg = CurrencyRegistry.sample();
export const c = (code: string) => reg.get(code)._unsafeUnwrap();
export const USD = c('USD');
export const m = (amount: string, code = 'USD') => Money.of(amount, c(code));
export const CLOSED_ON = '2026-12-10';
/** The moment of the close, and one before and one after it on the same day. */
export const CLOSED_AT = '2026-12-10T09:00:00.000Z';
export const BEFORE = '2026-12-10T07:00:00.000Z';
export const AFTER = '2026-12-10T18:00:00.000Z';
export const TODAY = '2026-12-28';

const rate = (base: string, value: string): Rate => ({
  base,
  quote: 'USD',
  value: new Decimal(value),
  date: TODAY,
  source: 'api',
});
export const tableOf = (eur = '1.25', rub = '0.0125') =>
  new RateTable(TODAY, [rate('EUR', eur), rate('RUB', rub)], reg);

export const account = (
  id: string,
  balance: Money,
  over: Partial<DatedAccount> = {},
): DatedAccount => ({
  id,
  name: id,
  bank: 'Bank',
  country: 'DE',
  kind: 'card',
  cardType: 'debit',
  isSpending: true,
  isPinned: false,
  sortOrder: 0,
  archived: false,
  balance,
  updatedOn: TODAY,
  first: null,
  ...over,
});

export const closed = (
  balances: Record<string, Money>,
  over: Partial<ClosedSnapshot> = {},
): ClosedSnapshot => ({
  id: 'nov',
  month: { year: 2026, month: 11 },
  kind: 'closed',
  takenOn: CLOSED_ON,
  takenAt: CLOSED_AT,
  balances: Object.entries(balances).map(([accountId, amount]) => ({ accountId, amount })),
  rates: [],
  plannedOutgoUsd: null,
  comment: null,
  ...over,
});
export const legacy = (over: Partial<LegacySnapshot> = {}): LegacySnapshot => ({
  id: 'leg',
  month: { year: 2026, month: 11 },
  kind: 'legacy',
  takenOn: CLOSED_ON,
  totals: [m('5000')],
  comment: null,
  ...over,
});

export const inflow = (
  id: string,
  amount: Money,
  receivedOn: string,
  over: Partial<Inflow> = {},
): Inflow => ({
  id,
  incomeSourceId: 'salary',
  amount,
  receivedOn,
  realisedRateToUsd: null,
  accountId: null,
  creditedAmount: null,
  note: null,
  ...over,
});
export const credited = (id: string, amount: Money, on: string, accountId: string, got = amount) =>
  inflow(id, amount, on, { accountId, creditedAmount: got });

export const source = (over: Partial<IncomeSource> = {}): IncomeSource => ({
  id: 'salary',
  name: 'Salary',
  grossAmount: m('3000'),
  taxRate: new Decimal(0),
  commissionRate: new Decimal(0),
  payDays: [5],
  isPrimary: true,
  defaultAccountId: null,
  activeFrom: '2025-01-01',
  activeTo: null,
  ...over,
});
export const transfer = (
  fromAccountId: string,
  toAccountId: string,
  sent: Money,
  received = sent,
  on = '2026-12-15',
  createdAt?: string,
): OwnTransfer => ({ fromAccountId, toAccountId, sent, received, on, createdAt });

export const asset = (over: Partial<Asset> = {}): Asset => ({
  id: 'car',
  name: 'Car',
  icon: null,
  color: null,
  value: null,
  valuedOn: null,
  countsInTotal: true,
  acquiredOn: '2026-12-15',
  purchasePrice: m('9000'),
  archived: false,
  ...over,
});
export const expense = (id: string, amount: Money, over: Partial<Expense> = {}): Expense => ({
  id,
  categoryId: 'c',
  name: id,
  amount,
  period: 'monthly',
  billingDay: 15,
  billingMonth: null,
  isEssential: true,
  activeFrom: '2025-01-01',
  activeTo: null,
  ...over,
});
export const budget = (id: string, monthlyLimit: Money, over: Partial<Budget> = {}): Budget => ({
  id,
  name: id,
  icon: null,
  monthlyLimit,
  activeFrom: '2025-01-01',
  activeTo: null,
  ...over,
});
