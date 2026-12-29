import { addDays, daysBetween, firstOfMonth, parseIso, toIso, type YearMonth } from './calendar.js';
import { scheduledPayouts, type IncomeSource, type Payout } from './income-source.js';
import type { Inflow } from './inflow.js';
import type { IsoDate } from './rate.js';

/** The owner closes a month once the payouts due by the 10th of the next one have arrived. */
export const CLOSE_PAYOUT_DAY = 10;
/** Pay that lands up to this many days before its pay day counts for it. */
export const PAYOUT_EARLY_DAYS = 5;

export type CloseReminder =
  | { month: YearMonth; state: 'ready' }
  /** `pending`: the names of the sources still owing a payout, in the order the sources came. */
  | { month: YearMonth; state: 'waiting'; pending: string[] };

/** Each payout, in date order, takes the earliest Inflow still free that could be its pay. */
function matchPay(payouts: readonly Payout[], inflows: readonly Inflow[]) {
  const free = [...inflows].sort((a, b) => a.receivedOn.localeCompare(b.receivedOn));
  const unpaid = payouts.filter((payout) => {
    const earliest = addDays(payout.date, -PAYOUT_EARLY_DAYS);
    // A settled date can account for an advance, never for a later receipt.
    const i = free.findIndex(
      (f) => f.receivedOn >= earliest && (!payout.marked || f.receivedOn <= payout.date),
    );
    if (i === -1) return !payout.marked;
    free.splice(i, 1);
    return false;
  });
  return { unpaid, free };
}

/**
 * The payouts `source` owes inside `[from, to]` that nothing was recorded for:
 * each is matched, in date order, to the earliest Inflow of the source still
 * unmatched and received from `PAYOUT_EARLY_DAYS` before its pay day up to today.
 */
export function payoutsWithoutInflow(input: {
  source: IncomeSource;
  inflows: readonly Inflow[];
  from: IsoDate;
  to: IsoDate;
  today: IsoDate;
}): Payout[] {
  const { source, inflows, from, to, today } = input;
  const own = inflows.filter((f) => f.incomeSourceId === source.id && f.receivedOn <= today);
  return matchPay(scheduledPayouts(source, from, to), own).unpaid;
}

/** How far before a period the Inflows matter: the pay day before it, and pay ahead of that. */
export const PAY_LOOKBACK_DAYS = 31 + PAYOUT_EARLY_DAYS;
/** How much of a payout has to have come for a much earlier Inflow to be that pay. */
export const SAME_PAY = 0.9;

/**
 * The payouts inside `[from, to]` whose pay is not on record, each with the
 * Inflows of the source that may be it all the same: `maybe` are the ones
 * nearer to this pay day than to the one before it.
 *
 * Pay moves by weeks around holidays. One that came earlier than
 * `PAYOUT_EARLY_DAYS`, that no other pay day accounts for, and that is about
 * as much as is due, is that pay. A smaller one, or one in another currency,
 * may be a bonus: only the person can tell.
 */
export function owedPayouts(input: {
  source: IncomeSource;
  inflows: readonly Inflow[];
  from: IsoDate;
  to: IsoDate;
  today: IsoDate;
}): { payout: Payout; maybe: string[] }[] {
  const { source, from, to, today } = input;
  const own = input.inflows.filter((f) => f.incomeSourceId === source.id && f.receivedOn <= today);
  const { unpaid, free } = matchPay(scheduledPayouts(source, from, to), own);
  const spare = matchPay(scheduledPayouts(source, addDays(from, -31), to), own).free;
  return unpaid.flatMap((payout) => {
    const { date, amount } = payout;
    const last = scheduledPayouts(source, addDays(date, -62), addDays(date, -1)).at(-1);
    const middle = addDays(date, last ? -daysBetween(last.date, date) / 2 : -15);
    const near = free.filter((f) => f.receivedOn > middle);
    const isPay = (f: Inflow) =>
      f.amount.currency.code === amount.currency.code &&
      f.amount.amount.gte(amount.amount.times(SAME_PAY));
    if (near.some((f) => spare.includes(f) && isPay(f))) return [];
    return [{ payout, maybe: near.map((f) => f.id) }];
  });
}

/**
 * Check the open interval before moving its cutoff. With no close, ask about
 * the last pay day only. A receipt on that day covers it, not another advance.
 */
export function beforeMark(
  source: IncomeSource,
  inflows: readonly Inflow[],
  today: IsoDate,
  closedOn?: IsoDate,
) {
  const yesterday = addDays(today, -1);
  const last = scheduledPayouts(source, addDays(today, -32), yesterday).at(-1)?.date;
  const from = closedOn ? addDays(closedOn, 1) : last;
  if (from && from <= yesterday) {
    const missing = owedPayouts({ source, inflows, from, to: yesterday, today }).map(
      (x) => x.payout.date,
    );
    if (missing.length) return { missing };
  }
  return inflows.some(
    (f) =>
      f.incomeSourceId === source.id && f.receivedOn <= today && (!last || f.receivedOn > last),
  )
    ? null
    : { record: true };
}

/**
 * Whether the closable month's money has arrived (spec §3, "Close reminder").
 * Nothing when no month can be closed. Otherwise the payouts each active
 * source owes from the 1st to the 10th of today's month are matched, in date
 * order, each to the earliest Inflow of that source still unmatched and
 * received from five days before its pay day up to today. A payout left
 * without one keeps its source in `pending`. Pay that came early counts even
 * before its day. Irregular sources (no pay days) and ended ones owe nothing
 * here. The reminder never blocks the close.
 */
export function closeReminder(input: {
  closable: YearMonth | null;
  sources: readonly IncomeSource[];
  inflows: readonly Inflow[];
  today: IsoDate;
}): CloseReminder | null {
  const { closable, sources, inflows, today } = input;
  if (!closable) return null;
  const { year, month } = parseIso(today);
  const from = firstOfMonth(today);
  const to = toIso(year, month, CLOSE_PAYOUT_DAY);
  const pending: string[] = [];
  for (const source of sources) {
    const owes = payoutsWithoutInflow({ source, inflows, from, to, today }).length > 0;
    if (owes) pending.push(source.name);
  }
  return pending.length
    ? { month: closable, state: 'waiting', pending }
    : { month: closable, state: 'ready' };
}
