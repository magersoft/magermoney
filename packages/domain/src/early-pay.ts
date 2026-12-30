import { addDays } from './calendar.js';
import { PAYOUT_EARLY_DAYS, SAME_PAY, owedPayouts } from './close-reminder.js';
import type { IncomeSource, Payout } from './income-source.js';
import { personalInflows } from './inflow.js';
import { Money } from './money.js';
import { heldBy, type OutflowsInput } from './outflows-to-date.js';
import type { IsoDate } from './rate.js';
import { isLater } from './moment.js';

/** One entry of an Account's journal: the balance after it. */
export interface DatedBalance {
  amount: Money;
  on: IsoDate;
  /** The moment of it, ISO. */
  at: string;
  /** Written down by the owner, and not moved by a Transfer or a credited Inflow. */
  byHand: boolean;
}

/** By Account, each oldest first. */
export type Journals = ReadonlyMap<string, readonly DatedBalance[]>;

/** A source whose pay a balance may hold already, and the day of that balance. */
export interface PayEarly {
  source: string;
  on: IsoDate;
}

/** A rise by more than this much of the pay is some other money, or not the pay alone. */
const MOST = 1.1;
/** A rise by less than this is not the pay, whatever was to be spent meanwhile. */
const LEAST = 0.5;

/** What one day, or one Transfer, has done to an Account. */
interface Step {
  id: string;
  on: IsoDate;
  at: string;
  byHand: boolean;
  since: IsoDate;
  by: Money;
}

interface Due {
  source: IncomeSource;
  payout: Payout;
  from: IsoDate;
  to: IsoDate;
}

/**
 * The payouts not recorded and not asked for in another way, each with the days
 * before it on which it may have come: a balance of the pay day or later is
 * asked about as `payToday` or `missing-inflow`.
 */
function dueSoon(input: OutflowsInput): Due[] {
  const { accounts, inflows, today, previous } = input;
  return input.sources.flatMap((source) =>
    owedPayouts({
      source,
      inflows,
      from: addDays(previous.takenOn, 1),
      to: addDays(today, PAYOUT_EARLY_DAYS),
      today,
    })
      .filter(
        ({ payout, maybe }) =>
          !maybe.length && heldBy(accounts, payout.date, source.defaultAccountId).held === 'none',
      )
      .map(({ payout }) => ({
        source,
        payout,
        from: addDays(payout.date, -PAYOUT_EARLY_DAYS),
        to: addDays(payout.date, -1),
      })),
  );
}

/** Where the pay of the source goes: its usual Account, or any while that is not known. */
function payable(input: OutflowsInput, source: IncomeSource): string[] {
  const active = input.accounts.filter((a) => !a.archived);
  const usual = active.filter((a) => a.id === source.defaultAccountId);
  return (usual.length ? usual : active).map((a) => a.id);
}

/**
 * The Accounts whose journals `earlyPay` needs; none on an ordinary day. Not
 * only the one the pay goes to: money moved from another is no pay, and only
 * the balances of that other one tell.
 */
export function journalsForPay(input: OutflowsInput): string[] {
  const { accounts, previous } = input;
  const written = (id: string, from: IsoDate, to: IsoDate) =>
    accounts.some((a) => a.id === id && a.updatedOn && a.updatedOn >= from && a.updatedOn <= to);
  const { takenOn } = previous;
  const may = dueSoon(input).some((due) =>
    payable(input, due.source).some((id) =>
      written(id, due.from > takenOn ? due.from : takenOn, due.to),
    ),
  );
  return may ? accounts.filter((a) => a.updatedOn && a.updatedOn >= takenOn).map((a) => a.id) : [];
}

/**
 * The sources whose pay came before its pay day and is in a balance, as far as
 * the records can tell, with nothing recorded for it. Until the pay day passes
 * nobody else asks, and what has gone is too little by the whole pay.
 *
 * A rise from one balance to the next is taken for the pay when all of it holds:
 *
 * - the later balance is written by hand, the last one of its day, after the
 *   close, at most `PAYOUT_EARLY_DAYS` before the pay day, on the Account the pay
 *   goes to;
 * - Inflows recorded on no Account since the earlier balance, and what the other
 *   Accounts have lost since then, by a balance or by a Transfer, do not explain
 *   it: they are taken off it;
 * - what is left of it is no more than a tenth over the pay, and no less than a
 *   tenth under it once `planned`, what the plan lets go between the two
 *   balances, is taken off, and never under a half.
 *
 * One rise is the pay of one source. Whatever is not known, a journal or a
 * rate, names nobody: a line on an ordinary day is worse than none.
 */
export function earlyPay(
  input: OutflowsInput & { journals?: Journals | undefined },
  planned: (after: IsoDate, to: IsoDate) => Money,
): PayEarly[] {
  const { journals = new Map<string, readonly DatedBalance[]>(), previous } = input;
  const { takenOn, takenAt } = previous;
  const needed = journalsForPay(input);
  if (!needed.length || needed.some((id) => !journals.has(id))) return [];

  const worth = (money: Money): Money | null =>
    input.table.convert(money, input.display.code).unwrapOr(null);
  /** In the display currency; null where one of them has no rate. */
  const sum = (list: readonly Money[]): Money | null =>
    list.reduce<Money | null>((total, x) => {
      const value = worth(x);
      return total && value && total.add(value)._unsafeUnwrap();
    }, Money.zero(input.display));
  const isAfterClose = (x: { on: IsoDate; at: string }) =>
    x.on > takenOn || (!!takenAt && isLater(x.at, takenAt));
  const steps = needed.flatMap((id) => {
    const changes = new Map<string, Step>();
    journals.get(id)!.forEach((now, i, journal) => {
      const was = journal[i - 1];
      if (!was) return;
      const { on, at, byHand } = now;
      // What is written twice in a day is written right the second time.
      const key = byHand ? `${on} ${isAfterClose(now)}` : at;
      const by = now.amount.subtract(was.amount)._unsafeUnwrap();
      const first = changes.get(key);
      changes.set(
        key,
        first
          ? { ...first, at, by: first.by.add(by)._unsafeUnwrap() }
          : { id, on, at, byHand, since: was.on, by },
      );
    });
    return [...changes.values()];
  });
  // A separate receipt never reached these Accounts, so it cannot explain a rise.
  const receipts = personalInflows(input.sources, input.inflows);
  const came = (rise: Step): Money | null => {
    const recorded = receipts
      .filter((f) => f.accountId === null && f.receivedOn >= rise.since && f.receivedOn <= rise.on)
      .map((f) => f.amount.multiply(-1));
    const moved = steps
      .filter((x) => x.id !== rise.id && x.on >= rise.since && x.by.isNegative())
      // A Transfer made before the balance was written is in the one it rose from.
      .filter((x) => x.byHand || isLater(x.at, rise.at))
      .map((x) => x.by);
    return sum([rise.by, ...recorded, ...moved]);
  };

  const taken = new Set<Step>();
  return dueSoon(input).flatMap(({ source, payout, from, to }) => {
    const pay = worth(payout.amount);
    const accounts = payable(input, source);
    const rise =
      pay &&
      steps.find((x) => {
        if (taken.has(x) || !x.byHand || !accounts.includes(x.id) || !isAfterClose(x)) return false;
        const more = x.on >= from && x.on <= to ? came(x) : null;
        if (!more) return false;
        const least = pay.amount.times(SAME_PAY).minus(planned(x.since, x.on).amount);
        return (
          more.amount.lte(pay.amount.times(MOST)) &&
          more.amount.gte(least) &&
          more.amount.gte(pay.amount.times(LEAST))
        );
      });
    if (!rise) return [];
    taken.add(rise);
    return [{ source: source.id, on: rise.on }];
  });
}
