import { describe, expect, it } from 'vitest';
import {
  CurrencyRegistry,
  Decimal,
  Money,
  RateHistory,
  RateTable,
  type IncomeSource,
  type Inflow,
  type Rate,
} from '@magermoney/domain';
import { buildDashboard } from '../src/modules/dashboard/application/build-dashboard.js';

/*
 * "Поступило" is money that already arrived, so each receipt is worth what
 * it was worth on its day. These pin that, for this month and for the month
 * the tile compares it with.
 */
const reg = CurrencyRegistry.sample();
const c = (code: string) => reg.get(code)._unsafeUnwrap();
const rate = (base: string, value: string, date: string): Rate => ({
  base,
  quote: 'USD',
  value: new Decimal(value),
  date,
  source: 'api',
});
/* Today EUR is 1.25 and RUB 0.0125: what the plan converts at. */
const table = new RateTable(
  '2026-09-17',
  [rate('EUR', '1.25', '2026-09-17'), rate('RUB', '0.0125', '2026-09-17')],
  reg,
);
/* EUR was 1.10 from August and 1.20 from the 8th of September. RUB has no history at all. */
const history = new RateHistory(
  [rate('EUR', '1.10', '2026-08-01'), rate('EUR', '1.20', '2026-09-08')],
  reg,
);
const source = (over: Partial<IncomeSource> = {}): IncomeSource => ({
  id: 's1',
  name: 'Agency',
  grossAmount: Money.of('3000', c('EUR')),
  taxRate: new Decimal(0),
  commissionRate: new Decimal(0),
  payDays: [3, 10],
  isPrimary: true,
  defaultAccountId: null,
  activeFrom: '2026-01-01',
  activeTo: null,
  ...over,
});
const lessons = source({
  id: 's2',
  name: 'Lessons',
  grossAmount: Money.of('50000', c('RUB')),
  isPrimary: false,
});
const inflow = (id: string, amount: Money, receivedOn: string, incomeSourceId = 's1'): Inflow => ({
  id,
  incomeSourceId,
  amount,
  receivedOn,
  realisedRateToUsd: null,
  accountId: null,
  creditedAmount: null,
  note: null,
});
const euros = (n: string) => Money.of(n, c('EUR'));
const capital = {
  total: Money.of('5000', c('USD')),
  availableUntilPayday: Money.of('800', c('USD')),
  unconvertible: [],
  groups: [],
  archived: [],
};
const input = (over: object = {}) => ({
  capital,
  assets: [],
  sources: [source(), lessons],
  expenses: [],
  budgets: [],
  inflows: [],
  table,
  history,
  registry: reg,
  display: 'USD',
  today: '2026-09-17',
  ...over,
});

describe('buildDashboard — what came in', () => {
  it("adds up this month's receipts at the rate of each one's own day", () => {
    const d = buildDashboard(
      input({
        inflows: [
          inflow('a', euros('1000'), '2026-09-03'),
          inflow('b', euros('1000'), '2026-09-10'),
        ],
      }),
    )!;
    // 1000 × 1.10 + 1000 × 1.20; today's 1.25 would make it 2500.
    expect(d.stats.income.amount.toString()).toBe('2300');
    expect(d.inflows.rows.find((r) => r.sourceId === 's1')?.received.toString()).toBe('2300');
  });

  it('measures last month at its own days too, so the change is between two facts', () => {
    const d = buildDashboard(
      input({
        inflows: [
          inflow('a', euros('1000'), '2026-09-10'),
          inflow('z', euros('1000'), '2026-08-12'),
        ],
      }),
    )!;
    expect(d.stats.income.previous.toString()).toBe('1100');
    expect(d.stats.income.delta).toBeCloseTo(1200 / 1100 - 1, 4);
  });

  it('names a receipt its day has no rate for, and counts the rest instead of making it zero', () => {
    const d = buildDashboard(
      input({
        inflows: [
          inflow('a', euros('1000'), '2026-09-03'),
          inflow('r', Money.of('50000', c('RUB')), '2026-09-05', 's2'),
        ],
      }),
    )!;
    expect(d.stats.income.amount.toString()).toBe('1100');
    expect(d.incomeUnconvertible).toEqual([{ kind: 'inflow', id: 'r', name: 'Lessons' }]);
  });

  it("names last month's receipt it cannot price too: the change is measured against it", () => {
    const d = buildDashboard(
      input({ inflows: [inflow('r', Money.of('50000', c('RUB')), '2026-08-05', 's2')] }),
    )!;
    expect(d.stats.income.previous.isZero()).toBe(true);
    expect(d.incomeUnconvertible).toEqual([{ kind: 'inflow', id: 'r', name: 'Lessons' }]);
  });

  it('names each source the plan cannot price once, beside the receipts', () => {
    const noRub = new RateTable('2026-09-17', [rate('EUR', '1.25', '2026-09-17')], reg);
    const d = buildDashboard(
      input({
        table: noRub,
        inflows: [inflow('r', Money.of('50000', c('RUB')), '2026-09-05', 's2')],
      }),
    )!;
    expect(d.incomeUnconvertible).toEqual([
      { kind: 'source', id: 's2', name: 'Lessons' },
      { kind: 'inflow', id: 'r', name: 'Lessons' },
    ]);
  });

  it('waits for the history, the way it waits for the rates', () => {
    expect(buildDashboard(input({ history: undefined }))).toBeUndefined();
  });
});
