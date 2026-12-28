import type Decimal from 'decimal.js';
import { err, ok, type Result } from 'neverthrow';
import type { Account } from './account.js';
import type { Asset } from './asset.js';
import { addDays } from './calendar.js';
import { payoutsWithoutInflow } from './close-reminder.js';
import type { Currency } from './currency.js';
import { exact } from './exact.js';
import type { IncomeSource } from './income-source.js';
import type { Inflow } from './inflow.js';
import { Money } from './money.js';
import type { IsoDate } from './rate.js';
import type { RateTable } from './rate-table.js';
import type { ClosedSnapshot } from './snapshot.js';

/** An Account with the day its owner last wrote its balance down; null when they never have. */
export interface DatedAccount extends Account {
  updatedOn: IsoDate | null;
}

/** A Transfer as far as the two balances know it: what left one Account and what reached the other. */
export interface OwnTransfer {
  fromAccountId: string;
  toAccountId: string;
  sent: Money;
  received: Money;
  on: IsoDate;
}

/** Why the records do not say what has gone. Every one names what the person can put right. */
export type OutflowsUnknown =
  /** Archived since the close with money on them: spent, moved or only put away. */
  | { code: 'archived-money'; accounts: string[] }
  /** Bought in the period for a price nobody wrote down. */
  | { code: 'asset-price'; assets: string[] }
  /** Dated between the days the balances were written: they may hold it or not. */
  | { code: 'unplaced'; inflows: string[]; assets: string[] }
  /** Their pay day has passed, no Inflow is recorded, and the balances may hold the money. */
  | { code: 'missing-inflow'; sources: string[] }
  /** More money than was recorded, which only an Inflow nobody wrote down can bring. */
  | { code: 'more-money' }
  | { code: 'no-rate'; currencies: string[] };

export interface OutflowsInput {
  /** The latest closed month; the period starts on the day after it was taken. */
  previous: ClosedSnapshot;
  /** Every Account, the archived ones too: what was moved out of one of them was not spent. */
  accounts: readonly DatedAccount[];
  /** Every Transfer since the close. */
  transfers: readonly OwnTransfer[];
  /** Every Inflow since `PAYOUT_EARLY_DAYS` before the close: pay may come ahead of its day. */
  inflows: readonly Inflow[];
  sources: readonly IncomeSource[];
  assets: readonly Asset[];
  /** Today's rates. */
  table: RateTable;
  display: Currency;
  today: IsoDate;
}

/** Sums kept apart by currency, to the last digit: converted once, at the end. */
class ByCurrency {
  private readonly sums = new Map<string, { currency: Currency; amount: Decimal }>();
  add(money: Money, sign: 1 | -1 = 1): void {
    const { currency } = money;
    const sum = this.sums.get(currency.code)?.amount ?? exact(0);
    this.sums.set(currency.code, { currency, amount: sum.plus(money.amount.times(sign)) });
  }
  /** In `display`, or the currencies the table cannot price. One that came to nothing needs no rate. */
  convert(table: RateTable, display: Currency): Result<Money, string[]> {
    let total = Money.zero(display);
    const unpriced: string[] = [];
    for (const { currency, amount } of this.sums.values()) {
      if (amount.isZero()) continue;
      const value = table.convert(Money.of(amount, currency), display.code);
      if (value.isErr()) unpriced.push(currency.code);
      else total = total.add(value.value)._unsafeUnwrap();
    }
    return unpriced.length ? err(unpriced) : ok(total);
  }
}

/**
 * Whether the balances hold money that moved on `day`. An Account written down
 * on that day or later does. `accountId` is where the money is known to go;
 * without it all the active Accounts have to agree.
 */
function heldBy(accounts: readonly DatedAccount[], day: IsoDate, accountId: string | null) {
  const active = accounts.filter((a) => !a.archived);
  const named = active.filter((a) => a.id === accountId);
  const among = named.length ? named : active;
  const holding = among.filter((a) => a.updatedOn !== null && a.updatedOn >= day).length;
  if (holding === 0) return 'none';
  return holding === among.length ? 'all' : 'some';
}

/** What the recorded operations put on an Account: credits and Transfers in, less Transfers out. */
function recordedOn(id: string, credits: readonly Inflow[], transfers: readonly OwnTransfer[]) {
  let sum = exact(0);
  for (const f of credits) if (f.accountId === id) sum = sum.plus(landed(f).amount);
  for (const t of transfers) {
    if (t.toAccountId === id) sum = sum.plus(t.received.amount);
    if (t.fromAccountId === id) sum = sum.minus(t.sent.amount);
  }
  return sum;
}

const landed = (f: Inflow): Money => f.creditedAmount ?? f.amount;

/**
 * What has gone since the last Month close, or the reason nobody can say. The
 * app keeps no record of spending (ADR 0002), so this is what the balances
 * lack: what they were at the close, plus what is recorded to have come, less
 * what they are now.
 *
 * It is worked out Account by Account in the Account's own currency and
 * converted once, at today's rates, so that a rate on the move is never
 * spending. `MonthResult.outflows` prices an Inflow on its own day and may
 * differ from it by that move. None of these count as gone:
 *
 * - a Transfer between own Accounts, whatever it lost in the exchange; only the
 *   fee of one within a currency does;
 * - what an Account opened since the close already had on it;
 * - the price of an Asset bought in the period.
 *
 * Money that did move without a record reads as spending until the other
 * balance is written down: a doubt is settled against the person's «free», and
 * where that would be a guess the answer is a reason instead of a number.
 */
export function outflowsToDate(input: OutflowsInput): Result<Money, OutflowsUnknown> {
  const { previous, accounts, table, display, today } = input;
  const from = addDays(previous.takenOn, 1);
  const inPeriod = (day: IsoDate) => day >= from && day <= today;
  const was = new Map(previous.balances.map((b) => [b.accountId, b.amount]));

  const left = accounts.filter((a) => a.archived && was.has(a.id) && !a.balance.isZero());
  if (left.length) return err({ code: 'archived-money', accounts: left.map((a) => a.id) });

  const bought = input.assets.filter((a) => a.acquiredOn !== null && inPeriod(a.acquiredOn));
  const priceless = bought.filter((a) => a.purchasePrice === null);
  if (priceless.length) return err({ code: 'asset-price', assets: priceless.map((a) => a.id) });

  const inflows = input.inflows.filter((f) => inPeriod(f.receivedOn));
  const transfers = input.transfers.filter((t) => inPeriod(t.on));
  const credits = inflows.filter((f) => f.accountId !== null);
  const account = new Map(input.sources.map((s) => [s.id, s.defaultAccountId]));
  const loose = inflows
    .filter((f) => f.accountId === null)
    .map((f) => ({
      id: f.id,
      money: f.amount,
      held: heldBy(accounts, f.receivedOn, account.get(f.incomeSourceId) ?? null),
    }));
  const purchases = bought.map((a) => ({
    id: a.id,
    money: a.purchasePrice!,
    held: heldBy(accounts, a.acquiredOn!, null),
  }));
  const unplaced = (list: { id: string; held: string }[]) =>
    list.filter((x) => x.held === 'some').map((x) => x.id);
  const nowhere = { inflows: unplaced(loose), assets: unplaced(purchases) };
  if (nowhere.inflows.length || nowhere.assets.length) return err({ code: 'unplaced', ...nowhere });

  const missing = input.sources.filter((source) =>
    payoutsWithoutInflow({ source, inflows: input.inflows, from, to: today, today }).some(
      (p) => heldBy(accounts, p.date, source.defaultAccountId) !== 'none',
    ),
  );
  if (missing.length) return err({ code: 'missing-inflow', sources: missing.map((s) => s.id) });

  const gone = new ByCurrency();
  for (const a of accounts) {
    const before = was.get(a.id);
    const recorded = recordedOn(a.id, credits, transfers);
    // An Account new to the period came with whatever its records do not explain.
    const own = exact(a.balance.amount).minus(recorded);
    gone.add(before ?? Money.of(own.isPositive() ? own : 0, a.balance.currency));
    gone.add(a.balance, -1);
  }
  for (const f of credits) gone.add(landed(f));
  for (const f of loose) if (f.held === 'all') gone.add(f.money);
  for (const p of purchases) if (p.held === 'all') gone.add(p.money, -1);
  // Within a currency the two sides meet by themselves and leave the fee.
  for (const t of transfers) {
    if (t.sent.currency.code === t.received.currency.code) continue;
    gone.add(t.received);
    gone.add(t.sent, -1);
  }

  return gone
    .convert(table, display)
    .mapErr((currencies): OutflowsUnknown => ({ code: 'no-rate', currencies }))
    .andThen((sum) => {
      const total = sum.round();
      // Less than the display currency can show is nothing, and never a minus zero.
      if (total.isZero()) return ok(Money.zero(display));
      return total.isNegative() ? err({ code: 'more-money' } as const) : ok(total);
    });
}
