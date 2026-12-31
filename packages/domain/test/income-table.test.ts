import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import {
  Decimal,
  Money,
  incomeTable,
  netMonthly,
  type IncomeSource,
  type IncomeSums,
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
const rate = (value: string) => new Decimal(value);
const separate = { separate: true };
const of = (sources: IncomeSource[], to = 'USD', table = tableOf()) =>
  incomeTable(sources, table, c(to), TODAY);
/** As a screen shows it: rounded once, at the very end. */
const shown = (sums: IncomeSums) =>
  sums.rows.map((r) => [r.period, r.net.round().toString(), r.gross.round().toString()]);
const orders = <T>(all: T[]): T[][] =>
  all.length < 2
    ? [all]
    : all.flatMap((one, i) => orders(all.filter((_, j) => j !== i)).map((rest) => [one, ...rest]));
const month = (sums: IncomeSums) => shown(sums)[1]!.slice(1);

describe('incomeTable', () => {
  it('is twelve months, a year over 260 days and a year over 2080 hours', () => {
    // 4200 a month before tax, 3780 after 10 %; the year is 50400 and 45360
    expect(shown(of([source(m('4200'), { taxRate: rate('0.1') })]).own)).toEqual([
      ['year', '45360', '50400'],
      ['month', '3780', '4200'],
      ['day', '174.46', '193.85'],
      ['hour', '21.81', '24.23'],
    ]);
  });

  it('counts each period from the exact month and not from the rounded one', () => {
    // 1000 USD at 1.16 is 862.0689…: twelve times the rounded 862.07 would be 10344.84
    const rows = shown(of([source(m('1000'))], 'EUR', tableOf('1.16')).own);
    expect(rows[0]).toEqual(['year', '10344.83', '10344.83']);
    expect(rows[1]).toEqual(['month', '862.07', '862.07']);
  });

  it.each([
    // 1231.85 / 1.136 = 1084.375, and 20.88 / 1.152 = 18.125: both stand on half a cent
    ['1.136', ['50.69', '90.43', '1090.73'], '1084.38'],
    ['1.152', ['0.02', '9.08', '11.78'], '18.13'],
  ])('rounds half a cent up at %s in whatever order the sources come', (eur, amounts, whole) => {
    for (const list of orders(amounts.map((amount) => source(m(amount)))))
      expect(month(of(list, 'EUR', tableOf(eur)).own)).toEqual([whole, whole]);
  });

  it('counts the year from the sum and not from a month that never ends', () => {
    // 1000.14 / 1.152 is 868.17708333…, and twelve of it are 10418.125 to the last digit
    const { rows } = of([source(m('1000.14'))], 'EUR', tableOf('1.152')).own;
    expect(rows[0]!.net.round().toString()).toBe('10418.13');
  });

  it('rounds half a cent up in every period of three currencies with their taxes', () => {
    /* By hand: 835.48 USD, 211.15 EUR and 106458.40 RUB net make 2118.025 EUR a month to the last
     * digit, and 97.755 a working day. Divided one by one they come to 97.75 a day. */
    const own = [
      source(m('1621.66'), { taxRate: rate('0.44'), commissionRate: rate('0.08') }),
      source(m('457.03', 'EUR'), { taxRate: rate('0.16'), commissionRate: rate('0.45') }),
      source(m('106458.40', 'RUB')),
    ];
    for (const list of orders([...own, source(m('228.75'), separate)])) {
      const table = of(list, 'EUR', tableOf('1.136'));
      expect(shown(table.own)).toEqual([
        ['year', '25416.3', '36671.58'],
        ['month', '2118.03', '3055.96'],
        ['day', '97.76', '141.04'],
        ['hour', '12.22', '17.63'],
      ]);
      expect(table.together).toMatchObject({ kind: 'known', tax: true, commission: true });
    }
  });

  it('never has more net than gross, however small a part of a cent the amount has', () => {
    const { own } = of([source(m('0.005'))]);
    expect(shown(own)[0]).toEqual(['year', '0.12', '0.12']);
    const taxed = of([source(m('100.005'), { taxRate: rate('0.1') })]).own;
    // 100.01 before tax, and 90.009 of it is 90.01
    expect(month(taxed)).toEqual(['90.01', '100.01']);
    expect(taxed.taken.toString()).toBe('10');
  });

  it('puts several currencies together in the one on show', () => {
    // 1000 USD, 1000 EUR at 1.25 and 80000 RUB at 0.0125
    const sources = [source(m('1000')), source(m('1000', 'EUR')), source(m('80000', 'RUB'))];
    expect(month(of(sources).own)).toEqual(['3250', '3250']);
    expect(month(of(sources, 'EUR').own)).toEqual(['2600', '2600']);
  });

  it('takes the commission from what the tax has left', () => {
    // 1000 × 0.85 × 0.9 = 765
    const { own } = of([source(m('1000'), { taxRate: rate('0.15'), commissionRate: rate('0.1') })]);
    expect(month(own)).toEqual(['765', '1000']);
    expect(own.taken.toString()).toBe('235');
    expect([own.tax, own.commission]).toEqual([true, true]);
  });

  it('says which of the two is taken, whichever source has it', () => {
    const taxed = source(m('100'), { taxRate: rate('0.2') });
    const charged = source(m('100'), { commissionRate: rate('0.05') });
    const flags = (...sources: IncomeSource[]) => {
      const { tax, commission } = of(sources).own;
      return [tax, commission];
    };
    expect(flags(source(m('100')))).toEqual([false, false]);
    expect(flags(source(m('100')), taxed)).toEqual([true, false]);
    expect(flags(charged, source(m('100')))).toEqual([false, true]);
    expect(flags(charged, taxed)).toEqual([true, true]);
    /* A tax outside the plan is told of in the sums together and not in the own ones. */
    const beside = of([source(m('100')), { ...taxed, ...separate }]);
    expect(beside.own.tax).toBe(false);
    expect(beside.together).toMatchObject({ kind: 'known', tax: true, commission: false });
  });

  it('is zero in every row with no sources, and with a source that brings nothing', () => {
    for (const sources of [[], [source(m('0'))]]) {
      const { own, together } = of(sources);
      expect(own.rows.flatMap((r) => [r.net.toString(), r.gross.toString()])).toEqual(
        Array(8).fill('0'),
      );
      expect(own.taken.isZero()).toBe(true);
      expect(together).toEqual({ kind: 'none' });
    }
  });

  it('leaves out what has ended and what has not started, on both sides', () => {
    const ended = { activeTo: '2026-12-27' };
    const later = { activeFrom: '2026-12-29' };
    const off = [ended, later].flatMap((p) => [
      source(m('500'), { ...p, taxRate: rate('0.5') }),
      source(m('500', 'GEL'), { ...p, ...separate }),
    ]);
    const { own, together } = of([source(m('100')), ...off]);
    expect(month(own)).toEqual(['100', '100']);
    expect(own.tax).toBe(false);
    expect(together).toEqual({ kind: 'none' });
    /* The first and the last day still count. */
    const lastDay = source(m('7'), { activeFrom: TODAY, activeTo: TODAY });
    expect(month(of([lastDay]).own)).toEqual(['7', '7']);
  });

  it('keeps separate income out of the own sums and adds it to the ones together', () => {
    const { own, together } = of([
      source(m('1000'), { taxRate: rate('0.1') }),
      source(m('400', 'EUR'), { ...separate, taxRate: rate('0.2'), commissionRate: rate('0.5') }),
    ]);
    expect(month(own)).toEqual(['900', '1000']);
    expect(own.taken.toString()).toBe('100');
    expect(own.commission).toBe(false);
    // 400 EUR is 500 USD, and 400 × 0.8 × 0.5 = 160 EUR is 200 USD
    if (together.kind !== 'known') throw new Error(together.kind);
    expect(shown(together)).toEqual([
      ['year', '13200', '18000'],
      ['month', '1100', '1500'],
      ['day', '50.77', '69.23'],
      ['hour', '6.35', '8.65'],
    ]);
    expect(together.outside.toString()).toBe('200');
    expect(together.taken.toString()).toBe('400');
    expect([together.tax, together.commission]).toEqual([true, true]);
  });

  it('gives no sum together while a separate source has no rate, and names the currency once', () => {
    const { own, together } = of([
      source(m('1000')),
      source(m('10'), separate),
      source(m('10', 'GEL'), separate),
      source(m('20', 'GEL'), separate),
    ]);
    expect(month(own)).toEqual(['1000', '1000']);
    expect(together).toEqual({ kind: 'noRate', codes: ['GEL'] });
  });

  it('leaves an own source without a rate out of its sums, and then knows none together', () => {
    const lost = source(m('10', 'GEL'), { taxRate: rate('0.3') });
    const { own, together } = of([source(m('1000')), lost, source(m('10'), separate)]);
    expect(month(own)).toEqual(['1000', '1000']);
    expect(own.tax).toBe(false);
    expect(together).toEqual({ kind: 'noRate', codes: ['GEL'] });
    expect(of([source(m('1000')), lost]).together).toEqual({ kind: 'none' });
  });

  it('names the currency on show when it is the one without a rate', () => {
    const { together } = of([source(m('10'), separate)], 'GEL');
    expect(together).toEqual({ kind: 'noRate', codes: ['GEL'] });
  });

  it('names a currency on show that the rates do not know at all', () => {
    const strange = { ...c('USD'), code: 'XXX' };
    const { together } = incomeTable([source(m('10'), separate)], tableOf(), strange, TODAY);
    expect(together).toEqual({ kind: 'noRate', codes: ['XXX'] });
  });

  it('keeps the month equal to the sum of the nets, however the rates divide', () => {
    const share = fc.integer({ min: 0, max: 99 }).map((n) => new Decimal(n).div(100));
    const one = fc
      .record({
        cents: fc.integer({ min: 0, max: 900_000_000 }),
        code: fc.constantFrom('USD', 'EUR', 'RUB'),
        taxRate: share,
        commissionRate: share,
        separate: fc.boolean(),
      })
      .map(({ cents, code, ...over }) =>
        source(Money.of(new Decimal(cents).div(100), c(code)), over),
      );
    fc.assert(
      fc.property(
        fc.array(one, { maxLength: 6 }),
        fc.constantFrom('USD', 'EUR', 'RUB'),
        (sources, to) => {
          const table = tableOf('1.1607', '0.012143');
          const sum = (list: IncomeSource[]) =>
            list.reduce(
              (all, s) => all.add(table.convert(netMonthly(s), to)._unsafeUnwrap())._unsafeUnwrap(),
              Money.zero(c(to)),
            );
          const { own, together } = of(sources, to, table);
          /* Within the last of forty digits: a division does not come back exactly. */
          const near = (a: Money, b: Decimal) =>
            expect(a.amount.minus(b).abs().lte('1e-20')).toBe(true);
          const mine = sources.filter((s) => !s.separate);
          near(own.rows[1]!.net, sum(mine).amount);
          for (const sums of together.kind === 'known' ? [own, together] : [own]) {
            const [year, perMonth, day, hour] = sums.rows;
            near(year!.net, perMonth!.net.amount.times(12));
            near(day!.net.multiply(260), year!.net.amount);
            near(hour!.gross.multiply(8), day!.gross.amount);
            near(sums.taken, perMonth!.gross.amount.minus(perMonth!.net.amount));
          }
          if (together.kind === 'known')
            near(together.rows[1]!.net, own.rows[1]!.net.amount.plus(together.outside.amount));
        },
      ),
    );
  });
});
