import { addDays, firstOfMonth, parseIso, toIso, type YearMonth } from './calendar.js';
import { payoutsBetween, type IncomeSource, type Payout } from './income-source.js';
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
  const unmatched = inflows
    .filter((f) => f.incomeSourceId === source.id && f.receivedOn <= today)
    .sort((a, b) => a.receivedOn.localeCompare(b.receivedOn));
  return payoutsBetween(source, from, to).filter((payout) => {
    const earliest = addDays(payout.date, -PAYOUT_EARLY_DAYS);
    const i = unmatched.findIndex((f) => f.receivedOn >= earliest);
    if (i === -1) return true;
    unmatched.splice(i, 1);
    return false;
  });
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
