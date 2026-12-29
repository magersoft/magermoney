import { addDays, daysBetween } from './calendar.js';
import { PAYOUT_EARLY_DAYS } from './close-reminder.js';
import { payoutsBetween, type IncomeSource, type Payout } from './income-source.js';
import type { Inflow } from './inflow.js';
import type { Money } from './money.js';
import type { IsoDate } from './rate.js';

/** The longest wait between two pay days: every Inflow has one of its own this close before it. */
const LONGEST_GAP_DAYS = 31;

/** A payout and what has been received for it; nothing yet while `received` is null. */
interface Expected {
  payout: Payout;
  received: Money | null;
}

/**
 * The payout an Inflow of `source` dated `on` would be for, or null when there
 * is none to expect or it cannot be told. It is what the plan expects
 * (`payoutsBetween`): the same days, the same parts, the same rounding.
 *
 * An Inflow does not say which payout it is, so each is matched to the pay day
 * nearest to it, a late one or one at most `PAYOUT_EARLY_DAYS` ahead, as in the
 * close reminder. The new Inflow is matched by the same rule. That is why what
 * was offered and accepted is not offered again, and why the pay day after it is
 * not offered weeks before it comes. Then, in this order:
 *
 * - A payout is recorded with its first Inflow, whatever the amount: pay is often
 *   not to the cent what was planned, and offering it whole once more would put
 *   it down twice. More money that still fits the expected sum is part of it.
 * - Where the nearest one is recorded, so may be another a few days off: two pay
 *   days close together, or on one date at the end of a short month.
 * - Money that came between, no less than half of the next payout, may be that
 *   payout far ahead of its day, or something else altogether. The next payout is
 *   then not offered at all: typing it by hand costs less than a second record.
 * - Whether a payout from before `since` is recorded the list does not say. It is
 *   not offered, and money nearer to the pay day after it may be for that one.
 */
export function expectedPayout(input: {
  source: IncomeSource;
  /** Every Inflow dated `since` or later; other sources' are left out here. */
  inflows: readonly Pick<Inflow, 'incomeSourceId' | 'receivedOn' | 'amount'>[];
  /** The first day `inflows` speaks for: a month before `on`, or earlier. */
  since: IsoDate;
  on: IsoDate;
}): Payout | null {
  const { source, since, on } = input;
  const inflows = input.inflows
    .filter((i) => i.incomeSourceId === source.id)
    /* Of one day the larger first: a gift beside the pay is not the pay, whatever the order of the list. */
    .sort(
      (a, b) => a.receivedOn.localeCompare(b.receivedOn) || b.amount.amount.cmp(a.amount.amount),
    );
  /* As far as the Inflows go: one left without its own pay day would take another's. */
  const last = inflows.reduce((day, i) => (i.receivedOn > day ? i.receivedOn : day), on);
  const expected: Expected[] = payoutsBetween(
    source,
    addDays(since, -LONGEST_GAP_DAYS),
    addDays(last, PAYOUT_EARLY_DAYS),
  )
    .filter((payout) => payout.amount.amount.gt(0))
    .map((payout) => ({ payout, received: null }));
  /** Payouts that something which came before them may already be. */
  const doubtful = new Set<Expected>();

  for (const { amount, receivedOn } of inflows) {
    const near = nearest(expected, receivedOn);
    const whole = near?.received?.add(amount).unwrapOr(null);
    if (near && whole?.amount.lte(near.payout.amount.amount)) {
      near.received = whole;
      continue;
    }
    const own = unrecorded(expected, receivedOn, near);
    if (own) own.received = amount;
    const next = following(expected, receivedOn);
    if (
      next &&
      (!own || (own.payout.date < since && away(next, receivedOn) < away(own, receivedOn))) &&
      amount.currency.code === next.payout.amount.currency.code &&
      amount.amount.times(2).gte(next.payout.amount.amount)
    )
      doubtful.add(next);
  }

  const mine = unrecorded(expected, on, nearest(expected, on));
  return mine && mine.payout.date >= since && !doubtful.has(mine) ? mine.payout : null;
}

const away = (e: Expected, day: IsoDate) => Math.abs(daysBetween(e.payout.date, day));
/** The one pay of that day is most likely for; of two as near, the earlier. */
function nearest(expected: readonly Expected[], day: IsoDate): Expected | undefined {
  const latest = addDays(day, PAYOUT_EARLY_DAYS);
  return expected
    .filter((e) => e.payout.date <= latest)
    .reduce<Expected | undefined>((a, b) => (a && away(a, day) <= away(b, day) ? a : b), undefined);
}
/** The nearest one, or the nearest of those a few days off when it is recorded. */
function unrecorded(
  expected: readonly Expected[],
  day: IsoDate,
  near: Expected | undefined,
): Expected | undefined {
  if (!near?.received) return near;
  return nearest(
    expected.filter((e) => !e.received && away(e, day) <= PAYOUT_EARLY_DAYS),
    day,
  );
}
/** The first one after that day. */
const following = (expected: readonly Expected[], day: IsoDate): Expected | undefined =>
  expected.find((e) => e.payout.date > day && !e.received);
