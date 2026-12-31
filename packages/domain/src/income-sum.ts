import type Decimal from 'decimal.js';
import type { Currency, CurrencyCode } from './currency.js';
import { exact } from './exact.js';
import { netMonthly, type IncomeSource } from './income-source.js';
import { Money } from './money.js';
import type { RateTable } from './rate-table.js';

/**
 * A sum of amounts in several currencies that has not been divided yet: what it
 * is in dollars over what the display currency costs. Dividing each amount by
 * itself cuts a digit off each of them, and then a sum that ends on half a cent
 * goes up or down by the order of its parts. Here nothing is cut before the one
 * division in `money`, so two screens that add the same income show the same.
 */
export class IncomeTotal {
  constructor(
    private readonly dollars: Decimal,
    private readonly rate: Decimal,
    private readonly display: Currency,
  ) {}

  plus(other: IncomeTotal): IncomeTotal {
    return new IncomeTotal(this.dollars.plus(other.dollars), this.rate, this.display);
  }

  minus(other: IncomeTotal): IncomeTotal {
    return new IncomeTotal(this.dollars.minus(other.dollars), this.rate, this.display);
  }

  /** `times` months over `over` parts; not rounded to the scale. */
  money(times = 1, over = 1): Money {
    const { amount } = Money.of(this.dollars.times(times), this.display);
    return Money.of(amount.div(this.rate.times(over)), this.display);
  }
}

export interface IncomeSum {
  net: IncomeTotal;
  gross: IncomeTotal;
  /** Whether any of the sources counted has a tax, and a commission. */
  tax: boolean;
  commission: boolean;
  /** Sources that are in no sum, each with the currency that has no rate. */
  lost: { source: IncomeSource; code: CurrencyCode }[];
}

/** What `sources` bring a month. Which of them count today is for the caller to say. */
export function sumIncome(
  sources: readonly IncomeSource[],
  table: RateTable,
  display: Currency,
): IncomeSum {
  /* Without a rate of its own the display currency still takes amounts written in it. */
  const rate = exact(table.rateOf(display.code).unwrapOr(1));
  const lost: IncomeSum['lost'] = [];
  let net = exact(0);
  let gross = net;
  let tax = false;
  let commission = false;
  for (const source of sources) {
    const from = source.grossAmount.currency.code;
    const converted = table.convert(source.grossAmount, display.code);
    if (converted.isErr()) {
      const { error } = converted;
      lost.push({ source, code: error.code === 'RATE_MISSING' ? error.base : error.currency });
      continue;
    }
    const own = from === display.code ? rate : table.rateOf(from)._unsafeUnwrap();
    net = net.plus(exact(netMonthly(source).amount).times(own));
    /* Rounded as the net is, or a part of a cent would leave less before tax than after it. */
    gross = gross.plus(exact(source.grossAmount.round().amount).times(own));
    tax ||= !source.taxRate.isZero();
    commission ||= !source.commissionRate.isZero();
  }
  return {
    net: new IncomeTotal(net, rate, display),
    gross: new IncomeTotal(gross, rate, display),
    tax,
    commission,
    lost,
  };
}
