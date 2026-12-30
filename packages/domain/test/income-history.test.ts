import { expect, it } from 'vitest';
import {
  CurrencyRegistry,
  Decimal,
  Money,
  RateHistory,
  incomeHistory,
  type Inflow,
} from '../src/index.js';

const reg = CurrencyRegistry.sample();
const currency = (code: string) => reg.get(code)._unsafeUnwrap();
const history = new RateHistory(
  ['1.25', '1.5'].map((price, i) => ({
    base: 'EUR',
    quote: 'USD',
    source: 'api' as const,
    date: '2019-01-0' + (i + 1),
    value: new Decimal(price),
  })),
  reg,
);
const receipt = (receivedOn: string, code = 'USD', incomeSourceId = 'own'): Inflow => ({
  id: receivedOn,
  incomeSourceId,
  receivedOn,
  amount: Money.of('10', currency(code)),
  realisedRateToUsd: null,
  creditedAmount: null,
  accountId: null,
  note: null,
});
const old = (month: string) => ({
  month,
  usd: '20',
  eur: '16',
  rub: '1600',
  usdRub: '80',
  eurUsd: '1.25',
});
const input = {
  today: '2020-03-10',
  display: currency('USD'),
  historyOn: () => history,
  hidden: false,
  sources: [
    { id: 'own', name: 'One', separate: false },
    { id: 'two', name: 'Studio', separate: true },
  ],
  legacy: [old('2018-12-01'), old('2019-01-01')],
  inflows: [
    receipt('2019-01-02', 'EUR', 'two'),
    receipt('2019-01-01', 'EUR'),
    receipt('2020-01-09'),
  ],
};

it('uses receipts instead of the sheet for the entire overlapping month, at their own daily rates', () => {
  const { years, total } = incomeHistory(input);
  expect(total?.toString()).toBe('57.5');
  expect(years.map((y) => y.year)).toEqual([2018, 2019, 2020]);
  const year = years[1]!;
  expect(year.total?.toString()).toBe('27.5');
  expect(year.mine?.toString()).toBe('12.5');
  expect(year.separate[0]?.total?.toString()).toBe('15');
  expect(year.months[0]?.replaced?.toString()).toBe('20');
  expect(year.months[1]?.replaced).toBeUndefined();
  expect(year.months[0]?.entries.map((e) => e.name)).toEqual(['One', 'Studio']);
  expect(year.months[1]?.total?.toString()).toBe('0');
  expect(years[0]!.months[1]?.kind).toBe('unknown');
  expect(years[2]!.months[3]?.kind).toBe('future');
  expect(years[2]!.average?.round().toString()).toBe('3.33');
  expect(years.map((y) => y.change)).toEqual([null, null, null]);
});

it('opens a new year only on receipt, never compares an unfinished year or a year after a gap', () => {
  const book = {
    ...input,
    legacy: [],
    today: '2021-01-01',
    inflows: [
      receipt('2018-01-01'),
      receipt('2019-01-01'),
      receipt('2019-02-01'),
      receipt('2021-01-06'),
    ],
  };
  const closed = incomeHistory(book);
  expect(closed.years.map((y) => y.year)).toEqual([2018, 2019]);
  expect(closed.years[1]!.change?.toFixed()).toBe('100');
  const opened = incomeHistory({ ...book, today: '2021-01-06' });
  expect(opened.years.at(-1)).toMatchObject({ year: 2021, current: true, change: null, count: 1 });
  expect(incomeHistory({ ...book, today: '2022-01-01' }).years.at(-1)?.change).toBeNull();
  expect(incomeHistory({ ...book, inflows: [] }).years).toEqual([]);
});
it('keeps zeroes, gaps and unpriced months distinct, including mixed years', () => {
  const legacy = [old('2018-01-01'), { ...old('2018-03-01'), usd: '0' }, old('2018-12-01')];
  const inflows = [
    receipt('2018-02-01'),
    receipt('2019-01-01', 'BTC', 'two'),
    receipt('2019-02-01'),
  ];
  const book = { ...input, legacy, inflows };
  const { years, total } = incomeHistory(book);
  expect(years[0]?.months[2]?.total?.toString()).toBe('0');
  expect(years[0]?.months[3]?.kind).toBe('unknown');
  expect(years[0]?.total?.toString()).toBe('50');
  expect(years[1]?.total).toBeNull();
  expect(years[1]?.mine?.toString()).toBe('10');
  expect(years[1]?.separate[0]?.total).toBeNull();
  expect(total).toBeNull();
  for (const [code, value] of [
    ['RUB', '1600'],
    ['EUR', '16'],
    ['USD', '20'],
    ['BTC', undefined],
  ] as const) {
    const single = incomeHistory({
      ...input,
      display: currency(code),
      inflows: [],
      legacy: [old('2006-05-01')],
    });
    expect(single.total?.toString()).toBe(value);
    expect(single.years[0]?.months[6]?.kind).toBe('unknown');
  }
});
it('does not read amounts or rates under the mask', () => {
  const unreadable = () => {
    throw new Error('read while hidden');
  };
  const masked = incomeHistory({
    ...input,
    hidden: true,
    legacy: [
      {
        ...old('2018-04-01'),
        get usd(): never {
          return unreadable();
        },
      },
    ],
    inflows: [
      {
        ...receipt('2020-03-01'),
        get amount(): never {
          return unreadable();
        },
      },
    ],
  });
  expect(masked.years.map((y) => y.total?.toString())).toEqual(['0', '0']);
});
it('avoids division by zero and partial comparisons when a rate is absent', () => {
  const legacy = Array.from({ length: 12 }, (_, i) => ({
    ...old('2018-' + String(i + 1).padStart(2, '0') + '-01'),
    usd: '0',
  }));
  const book = {
    ...input,
    today: '2021-01-01',
    legacy,
    inflows: [receipt('2019-01-01'), receipt('2020-01-01')],
  };
  expect(incomeHistory(book).years[1]?.change).toBeNull();
  expect(
    incomeHistory({ ...book, inflows: [receipt('2019-01-01', 'BTC'), receipt('2020-01-01')] })
      .years[2]?.change,
  ).toBeNull();
});
