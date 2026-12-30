import type Decimal from 'decimal.js';
import { err, ok, type Result } from 'neverthrow';
import type { Account } from './account.js';
import type { Asset } from './asset.js';
import { addDays } from './calendar.js';
import { PAYOUT_EARLY_DAYS, owedPayouts } from './close-reminder.js';
import type { Currency } from './currency.js';
import { exact } from './exact.js';
import type { IncomeSource } from './income-source.js';
import { personalInflows, type Inflow } from './inflow.js';
import { Money } from './money.js';
import type { IsoDate } from './rate.js';
import type { RateTable } from './rate-table.js';
import { sideOfClose, sideOfInflow, type ClosedSnapshot } from './snapshot.js';
import { isLater } from './moment.js';

/** An Account with when its owner wrote its balance down. */
export interface DatedAccount extends Account {
  /** The day of the latest balance they wrote; null when they never have. */
  updatedOn: IsoDate | null;
  /** The moment of it, ISO. */
  updatedAt?: string | null | undefined;
  /**
   * The first balance they ever wrote and the moment they did, ISO; null when
   * they never have, absent from an answer that does not say it.
   */
  first?: { amount: Money; at: string } | null | undefined;
}

/** A Transfer as far as the two balances know it: what left one Account and what reached the other. */
export interface OwnTransfer {
  fromAccountId: string;
  toAccountId: string;
  sent: Money;
  received: Money;
  on: IsoDate;
  /** When it was written down, ISO; absent from an answer that does not say it. */
  createdAt?: string | undefined;
}

/** Why the records do not say what has gone. Every one names what the person can put right. */
export type OutflowsUnknown =
  /** Archived since the close with money on them: spent, moved or only put away. */
  | { code: 'archived-money'; accounts: string[] }
  /** Bought in the period for a price nobody wrote down. */
  | { code: 'asset-price'; assets: string[] }
  /**
   * Dated between the days the balances were written: they may hold it or not.
   * `accounts` are the ones written before it, and updating them settles it.
   */
  | { code: 'unplaced'; inflows: string[]; assets: string[]; accounts: string[] }
  /**
   * Their pay day has passed, no Inflow is recorded for it, and the balances may
   * hold the money. `inflows` are recorded ones that may be this very pay:
   * asking for it again would write it down twice.
   */
  | { code: 'missing-inflow'; sources: string[]; inflows: string[] }
  /**
   * More money than was recorded, which only an Inflow nobody wrote down can
   * bring, or one of `inflows`, recorded and dated out of the period.
   */
  | { code: 'more-money'; inflows: string[] }
  /** Dated the day of the close, or new since, and the answers do not say which came first. */
  | { code: 'no-order' }
  | { code: 'no-rate'; currencies: string[] };

export interface OutflowsInput {
  /** The latest closed month; the period starts on the day after it was taken. */
  previous: ClosedSnapshot;
  /** Every Account, the archived ones too: what was moved out of one of them was not spent. */
  accounts: readonly DatedAccount[];
  /** Every Transfer since the close. */
  transfers: readonly OwnTransfer[];
  /** Every Inflow since `PAY_LOOKBACK_DAYS` before the close: which pay day one is for shows beside the last. */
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
 * Whether the balances hold money that moved on `day`, and the Accounts that do
 * not yet. An Account written down
 * on that day or later does; `after` is the close on that very day the money
 * came after, so a balance written before it does not. `accountId` is where the
 * money is known to go; without it all the active Accounts have to agree.
 */
export function heldBy(
  accounts: readonly DatedAccount[],
  day: IsoDate,
  accountId: string | null,
  after?: string | null,
) {
  const active = accounts.filter((a) => !a.archived);
  const named = active.filter((a) => a.id === accountId);
  const among = named.length ? named : active;
  const behind = among.filter((a) => {
    if (a.updatedOn === null || a.updatedOn < day) return true;
    return after && a.updatedOn === day && a.updatedAt && !isLater(a.updatedAt, after);
  });
  const held = behind.length === among.length ? 'none' : behind.length ? 'some' : 'all';
  return { held, behind: behind.map((a) => a.id) };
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

/** What an Account that was not in the close had of its own, before the records of the period. */
function startOf(
  a: DatedAccount,
  recorded: Decimal,
  period: {
    takenAt: string | null | undefined;
    credits: readonly Inflow[];
    transfers: readonly OwnTransfer[];
  },
): Decimal {
  const { first, updatedAt } = a;
  const { takenAt } = period;
  const nothing = exact(0);
  if (first && takenAt && isLater(first.at, takenAt)) {
    const earlier = (x: { createdAt?: string | undefined }) =>
      x.createdAt !== undefined && isLater(first.at, x.createdAt);
    const credits = period.credits.filter((f) => f.accountId === a.id && earlier(f));
    const transfers = period.transfers.filter(
      (t) => [t.fromAccountId, t.toAccountId].includes(a.id) && earlier(t),
    );
    const came = exact(first.amount.amount).minus(recordedOn(a.id, credits, transfers));
    // Less than the records had put on it by then is spending, and not a debt it came with.
    return came.isNegative() && credits.length + transfers.length > 0 ? nothing : came;
  }
  const own = exact(a.balance.amount).minus(recorded);
  // Brought back from the archive and not written down since: it has what it had.
  if (first && takenAt && updatedAt && isLater(takenAt, updatedAt)) return own;
  return own.isPositive() ? own : nothing;
}

/** Recorded near the close or since it, and not in the figure: each may be the money there is more of. */
function uncounted(input: OutflowsInput, counted: readonly { id: string }[]): string[] {
  const { takenOn, takenAt } = input.previous;
  const ids = new Set(counted.map((f) => f.id));
  const near = addDays(takenOn, -PAYOUT_EARLY_DAYS);
  return input.inflows
    .filter((f) => !ids.has(f.id))
    .filter(
      (f) => f.receivedOn >= near || (takenAt && f.createdAt && isLater(f.createdAt, takenAt)),
    )
    .map((f) => f.id);
}

const landed = (f: Inflow): Money => f.creditedAmount ?? f.amount;

/** What has gone, in the display currency. */
export interface OutflowsFound {
  total: Money;
  /** `total` before it was rounded: whatever is taken off it is rounded once, after that. */
  exact: Money;
  /** By Account: what each lacks of what it had and what was recorded on it. */
  lost: ReadonlyMap<string, Money>;
  /** What of that was paid for Assets, so it is not in `total`. */
  bought: Money;
  /**
   * The sources whose pay day is today, with no Inflow that could be the pay
   * and a balance written today that may hold it: if it does, `total` is less
   * than has gone by as much.
   */
  payToday: string[];
}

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
 * - what an Account opened since the close came with, a debt too;
 * - the price of an Asset bought in the period.
 *
 * What belongs to the period on the day of the close itself is told by the
 * order the records were written in (`sideOfClose`), and an Asset of that day
 * never does. Money that did move
 * without a record reads as spending until the other balance is written down: a
 * doubt is settled against the person's «free», and where that would be a guess
 * the answer is a reason instead of a number.
 */
export function findOutflows(all: OutflowsInput): Result<OutflowsFound, OutflowsUnknown> {
  const input = { ...all, inflows: personalInflows(all.sources, all.inflows) };
  const { previous, accounts, table, display, today } = input;
  const { takenOn, takenAt } = previous;
  const was = new Map(previous.balances.map((b) => [b.accountId, b.amount]));

  const left = accounts.filter((a) => a.archived && was.has(a.id) && !a.balance.isZero());
  if (left.length) return err({ code: 'archived-money', accounts: left.map((a) => a.id) });

  const sided = input.inflows.map((inflow) => ({ inflow, side: sideOfInflow(previous, inflow) }));
  const moved = input.transfers.map((transfer) => ({
    transfer,
    side: sideOfClose(previous, { ...transfer, movesBalance: true }),
  }));
  const isNew = (a: DatedAccount) => !a.archived && !was.has(a.id);
  const unordered =
    [...sided, ...moved].some((x) => x.side === 'unknown') ||
    accounts.some((a) => isNew(a) && (a.first === undefined || (a.first && !takenAt)));
  if (unordered) return err({ code: 'no-order' });

  // One of the day of the close was most likely paid for before it, whenever it was
  // written down: taken for a later one, its price would be free to spend once more.
  const bought = input.assets.flatMap((asset) => {
    const on = asset.acquiredOn;
    return on !== null && on > takenOn && on <= today ? [{ asset, on }] : [];
  });
  const priceless = bought.filter((x) => x.asset.purchasePrice === null);
  if (priceless.length)
    return err({ code: 'asset-price', assets: priceless.map((x) => x.asset.id) });

  const inflows = sided.filter((x) => x.side === 'after').map((x) => x.inflow);
  const transfers = moved.filter((x) => x.side === 'after').map((x) => x.transfer);
  const credits = inflows.filter((f) => f.accountId !== null);
  const account = new Map(input.sources.map((s) => [s.id, s.defaultAccountId]));
  const since = (day: IsoDate) => (day === takenOn ? takenAt : null);
  const loose = inflows
    .filter((f) => f.accountId === null && f.receivedOn <= today)
    .map((f) => ({
      id: f.id,
      money: f.amount,
      ...heldBy(accounts, f.receivedOn, account.get(f.incomeSourceId) ?? null, since(f.receivedOn)),
    }));
  const purchases = bought.map(({ asset, on }) => ({
    id: asset.id,
    money: asset.purchasePrice!,
    ...heldBy(accounts, on, null),
  }));
  const unplaced = [...loose, ...purchases].filter((x) => x.held === 'some');
  if (unplaced.length) {
    const among = (list: { id: string }[]) =>
      unplaced.filter((x) => list.some((y) => y.id === x.id)).map((x) => x.id);
    const behind = new Set(unplaced.flatMap((x) => x.behind));
    return err({
      code: 'unplaced',
      inflows: among(loose),
      assets: among(purchases),
      accounts: accounts.filter((a) => behind.has(a.id)).map((a) => a.id),
    });
  }

  // A pay day is over the day after it: until then its money may still come.
  const missing = input.sources.flatMap((source) =>
    owedPayouts({
      source,
      inflows: input.inflows,
      from: addDays(takenOn, 1),
      to: addDays(today, -1),
      today,
    })
      .filter((x) => heldBy(accounts, x.payout.date, source.defaultAccountId).held !== 'none')
      .map((x) => ({ source: source.id, maybe: x.maybe })),
  );
  if (missing.length)
    return err({
      code: 'missing-inflow',
      sources: [...new Set(missing.map((x) => x.source))],
      inflows: [...new Set(missing.flatMap((x) => x.maybe))],
    });

  const payToday = input.sources.filter((source) =>
    owedPayouts({
      source,
      inflows: input.inflows,
      from: takenOn < today ? addDays(takenOn, 1) : today,
      to: today,
      today,
    }).some(
      (x) =>
        x.payout.date === today &&
        !x.maybe.length &&
        heldBy(accounts, today, source.defaultAccountId, since(today)).held !== 'none',
    ),
  );

  const gone = new ByCurrency();
  const lost = new Map<string, Money>();
  for (const a of accounts) {
    const recorded = recordedOn(a.id, credits, transfers);
    const { currency } = a.balance;
    const start =
      was.get(a.id) ?? Money.of(startOf(a, recorded, { takenAt, credits, transfers }), currency);
    const loss = exact(start.amount).plus(recorded).minus(a.balance.amount);
    gone.add(start);
    gone.add(a.balance, -1);
    table.convert(Money.of(loss, currency), display.code).map((value) => lost.set(a.id, value));
  }
  for (const f of credits) gone.add(landed(f));
  for (const f of loose) if (f.held === 'all') gone.add(f.money);
  const spentOn = new ByCurrency();
  for (const p of purchases)
    if (p.held === 'all') {
      gone.add(p.money, -1);
      spentOn.add(p.money);
    }
  // Within a currency the two sides meet by themselves and leave the fee.
  for (const t of transfers) {
    if (t.sent.currency.code === t.received.currency.code) continue;
    gone.add(t.received);
    gone.add(t.sent, -1);
  }

  const noRate = (currencies: string[]): OutflowsUnknown => ({ code: 'no-rate', currencies });
  return gone
    .convert(table, display)
    .andThen((sum) => spentOn.convert(table, display).map((spent) => ({ sum, spent })))
    .mapErr(noRate)
    .andThen(({ sum, spent }) => {
      const total = sum.round();
      if (total.isNegative() && !total.isZero())
        return err({
          code: 'more-money',
          inflows: uncounted(input, [...credits, ...loose.filter((f) => f.held === 'all')]),
        } as const);
      // Less than the display currency can show is nothing, and never a minus zero.
      return ok({
        total: total.isZero() ? Money.zero(display) : total,
        exact: sum,
        lost,
        bought: spent,
        payToday: payToday.map((s) => s.id),
      });
    });
}

export const outflowsToDate = (input: OutflowsInput): Result<Money, OutflowsUnknown> =>
  findOutflows(input).map((found) => found.total);
