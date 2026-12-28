import { addDays, daysBetween } from './calendar.js';
import { PAYOUT_EARLY_DAYS } from './close-reminder.js';
import {
  PAYDAY_LOOKAHEAD_DAYS,
  payoutsBetween,
  type IncomeSource,
  type Payout,
} from './income-source.js';
import type { Inflow } from './inflow.js';
import type { Money } from './money.js';
import type { IsoDate } from './rate.js';

/** Far enough back for the pay day before any day of a monthly schedule. */
const LOOKBACK_DAYS = 31;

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
 * was offered and accepted is not offered again. Then, in this order:
 *
 * - A payout is recorded with its first Inflow, whatever the amount: pay is often
 *   not to the cent what was planned, and offering it whole once more would put
 *   it down twice. More money that still fits the expected sum is part of it.
 * - Where the nearest one is recorded, so may be another a few days off: two pay
 *   days close together, or on one date at the end of a short month.
 * - Money that came between, no less than half of the next payout, may be that
 *   payout far ahead of its day, or something else altogether. The next payout is
 *   then not offered at all: typing it by hand costs less than a second record.
 */
export function expectedPayout(input: {
  source: IncomeSource;
  /** Any Inflows from a month before `on`; other sources' are left out here. */
  inflows: readonly Inflow[];
  on: IsoDate;
}): Payout | null {
  const { source, on } = input;
  const expected: Expected[] = payoutsBetween(
    source,
    addDays(on, -LOOKBACK_DAYS),
    addDays(on, PAYDAY_LOOKAHEAD_DAYS),
  )
    .filter((payout) => payout.amount.amount.gt(0))
    .map((payout) => ({ payout, received: null }));
  /** Payouts that something which came before them may already be. */
  const doubtful = new Set<Expected>();

  const inflows = input.inflows
    .filter((i) => i.incomeSourceId === source.id)
    /* Of one day the smaller first, so that the order of the list decides nothing. */
    .sort(
      (a, b) => a.receivedOn.localeCompare(b.receivedOn) || a.amount.amount.cmp(b.amount.amount),
    );
  for (const { amount, receivedOn } of inflows) {
    const near = nearest(expected, receivedOn);
    const whole = near?.received?.add(amount).unwrapOr(null);
    if (near && whole?.amount.lte(near.payout.amount.amount)) {
      near.received = whole;
      continue;
    }
    const own = unrecorded(expected, receivedOn, near);
    if (own) {
      own.received = amount;
      continue;
    }
    const next = following(expected, receivedOn);
    if (
      next &&
      amount.currency.code === next.payout.amount.currency.code &&
      amount.amount.times(2).gte(next.payout.amount.amount)
    )
      doubtful.add(next);
  }

  const mine = unrecorded(expected, on, nearest(expected, on)) ?? following(expected, on);
  return mine && !mine.received && !doubtful.has(mine) ? mine.payout : null;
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
