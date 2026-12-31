import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import {
  Decimal,
  Money,
  incomeTable,
  monthPlan,
  sumIncome,
  type IncomeSource,
} from '../src/index.js';
import { TODAY, c, m, tableOf } from './support/plan.js';

const source = (gross: Money, over: Partial<IncomeSource> = {}): IncomeSource => ({
  id: 'job',
  name: 'Job',
  grossAmount: gross,
  taxRate: new Decimal(0),
  commissionRate: new Decimal(0),
  payDays: [10],
  isPrimary: false,
  defaultAccountId: null,
  activeFrom: '2026-01-01',
  activeTo: null,
  ...over,
});
const net = (sources: IncomeSource[], to = 'EUR', table = tableOf('1.136')) =>
  sumIncome(sources, table, c(to)).net.money().round().toString();

/** The sum as a fraction of whole numbers, by hand: nothing in it is ever cut off. */
function byHand(list: { cents: number; code: string }[], to: string, times: number, over: number) {
  const PER = { USD: 1_000_000n, EUR: 1_160_700n, RUB: 12_143n } as Record<string, bigint>;
  const top =
    list.reduce((sum, one) => sum + BigInt(one.cents) * PER[one.code]!, 0n) * BigInt(times);
  const bottom = PER[to]! * BigInt(over);
  /* Half a cent goes up. */
  return new Decimal(((2n * top + bottom) / (2n * bottom)).toString()).div(100).toString();
}

describe('sumIncome', () => {
  it('stands on half a cent in mixed currencies too, and rounds it up', () => {
    // 94492.80 RUB at 0.0125 are 1181.16 USD; with 50.69 USD that is 1231.85, or 1084.375 EUR
    const mixed = [source(m('50.69')), source(m('94492.80', 'RUB'))];
    expect(net(mixed)).toBe('1084.38');
    expect(net([...mixed].reverse())).toBe('1084.38');
    expect(net([source(m('0.01', 'EUR')), ...mixed])).toBe('1084.39');
  });

  it('needs no rate for money already in the currency on show, and names what it lost', () => {
    const [own, dollars] = [source(m('10.01', 'GEL')), source(m('5'), { id: 'lost' })];
    const { net, gross, lost } = sumIncome([own, dollars], tableOf(), c('GEL'));
    expect([net.money().toString(), gross.money().toString()]).toEqual(['10.01', '10.01']);
    expect(lost).toEqual([{ source: dollars, code: 'GEL' }]);
    expect(sumIncome([own], tableOf(), c('USD')).lost).toEqual([{ source: own, code: 'GEL' }]);
  });

  it('is the exact sum in every period, and the same for the plan and for its table', () => {
    const code = fc.constantFrom('USD', 'EUR', 'RUB');
    const list = fc.array(fc.record({ cents: fc.integer({ min: 0, max: 9_000_000_000 }), code }), {
      maxLength: 6,
    });
    const table = tableOf('1.1607', '0.012143');
    fc.assert(
      fc.property(list, code, (all, to) => {
        const sources = all.map((one) =>
          source(Money.of(new Decimal(one.cents).div(100), c(one.code))),
        );
        const shown = (money: Money) => money.round().toString();
        const { rows } = incomeTable(sources, table, c(to), TODAY).own;
        expect(rows.map((row) => shown(row.net))).toEqual([
          byHand(all, to, 12, 1),
          byHand(all, to, 1, 1),
          byHand(all, to, 12, 260),
          byHand(all, to, 12, 2080),
        ]);
        for (const order of [sources, [...sources].reverse()]) {
          const plan = { sources: order, expenses: [], budgets: [], table, display: c(to) };
          expect(shown(monthPlan({ ...plan, today: TODAY }).netIncome)).toBe(shown(rows[1]!.net));
        }
      }),
      { numRuns: 1_000 },
    );
  });
});
