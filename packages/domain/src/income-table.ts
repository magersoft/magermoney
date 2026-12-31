import type { Currency, CurrencyCode } from './currency.js';
import { isActiveOn } from './active-period.js';
import { netMonthly, type IncomeSource } from './income-source.js';
import { Money } from './money.js';
import type { RateTable } from './rate-table.js';
import type { IsoDate } from './rate.js';

/** 52 weeks of five days, and 40 hours in each: what a day and an hour of the plan are counted by. */
export const WORK_DAYS_A_YEAR = 260;
export const WORK_HOURS_A_YEAR = 2080;

export type IncomePeriod = 'year' | 'month' | 'day' | 'hour';

/** Months of the plan in each period, as a fraction, so that a sum is divided once. */
const PERIODS: readonly [IncomePeriod, times: number, over: number][] = [
  ['year', 12, 1],
  ['month', 1, 1],
  ['day', 12, WORK_DAYS_A_YEAR],
  ['hour', 12, WORK_HOURS_A_YEAR],
];

export interface IncomeTableRow {
  period: IncomePeriod;
  net: Money;
  gross: Money;
}

/** Nothing here is rounded: whoever shows an amount rounds it, once. */
export interface IncomeSums {
  rows: IncomeTableRow[];
  /** What tax and commission take in a month. */
  taken: Money;
  /** Whether any of the sources counted has a tax, and a commission. */
  tax: boolean;
  commission: boolean;
}

export type IncomeTogether =
  | { kind: 'none' }
  /** No sum at all: one without a part of it would look like a whole one. */
  | { kind: 'noRate'; codes: CurrencyCode[] }
  | ({
      kind: 'known';
      /** Net a month of what stands outside the plan. */ outside: Money;
    } & IncomeSums);

export interface IncomeTable {
  /** The sources of the plan. One without a rate is left out, as it is of the plan's own total. */
  own: IncomeSums;
  /** The same with separate income (ADR 0034), which nothing else in the plan counts. */
  together: IncomeTogether;
}

/** What the sources active on `today` bring over a year, a month, a working day and an hour. */
export function incomeTable(
  sources: readonly IncomeSource[],
  table: RateTable,
  display: Currency,
  today: IsoDate,
): IncomeTable {
  const active = sources.filter((s) => isActiveOn(s, today));
  const codes = new Set<CurrencyCode>();
  const total = (list: readonly IncomeSource[]) => {
    let net = Money.zero(display);
    let gross = net;
    let tax = false;
    let commission = false;
    for (const s of list) {
      const pair = table
        .convert(netMonthly(s), display.code)
        .andThen((n) => table.convert(s.grossAmount, display.code).map((g) => [n, g] as const));
      if (pair.isErr()) {
        codes.add(pair.error.code === 'RATE_MISSING' ? pair.error.base : pair.error.currency);
        continue;
      }
      net = net.add(pair.value[0])._unsafeUnwrap();
      gross = gross.add(pair.value[1])._unsafeUnwrap();
      tax ||= !s.taxRate.isZero();
      commission ||= !s.commissionRate.isZero();
    }
    return { net, gross, tax, commission };
  };
  type Total = ReturnType<typeof total>;
  const sums = ({ net, gross, tax, commission }: Total): IncomeSums => ({
    rows: PERIODS.map(([period, times, over]) => ({
      period,
      net: Money.of(net.amount.times(times).div(over), display),
      gross: Money.of(gross.amount.times(times).div(over), display),
    })),
    taken: gross.subtract(net)._unsafeUnwrap(),
    tax,
    commission,
  });

  const own = total(active.filter((s) => !s.separate));
  const separate = active.filter((s) => s.separate);
  const outside = total(separate);
  return {
    own: sums(own),
    together: !separate.length
      ? { kind: 'none' }
      : codes.size
        ? { kind: 'noRate', codes: [...codes] }
        : {
            kind: 'known',
            outside: outside.net,
            ...sums({
              net: own.net.add(outside.net)._unsafeUnwrap(),
              gross: own.gross.add(outside.gross)._unsafeUnwrap(),
              tax: own.tax || outside.tax,
              commission: own.commission || outside.commission,
            }),
          },
  };
}
