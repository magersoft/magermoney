/**
 * One account, one month: what moved on it, when, and where each movement came
 * from. Pure — no Vue, no i18n, no rates. The screen decides what the months
 * and the origins are called.
 *
 * Balances are declared, not computed (CONTEXT.md, Balance entry), so a
 * movement is not stored anywhere: it is the difference between an entry and
 * the entry before it. That difference is what the owner actually reads as an
 * operation, and it is the only figure on this screen that is not written down
 * in the journal.
 *
 * The very first entry an account ever had has nothing before it. It is read as
 * the money arriving: an account that was opened with 1 000 did receive 1 000,
 * and a screen that showed that month as empty would be hiding the one movement
 * it has.
 */
import type { BalanceEntryDto } from '@magermoney/contracts';
import { Decimal, firstOfMonth, lastOfMonth, type IsoDate } from '@magermoney/domain';
import { localDay } from '@/shared/dates/today';
import { newestFirst } from './journal-order';
import { isStated } from './optimistic-balances';

/** An entry of a Spend is `manual` for clients that know of none, and has a mark (ADR 0040). */
export type MovementOrigin = BalanceEntryDto['origin'] | 'spend';

/** One entry, read as the operation it performed. */
export interface AccountMovement {
  /** The entry's id: the row leads back to the entry it was derived from. */
  id: string;
  /** The local calendar day it fell on — the day the owner lived through. */
  day: IsoDate;
  recordedAt: string;
  origin: MovementOrigin;
  /** Signed and exact: `-200`, `700`. */
  delta: string;
  /** The balance the entry declared. */
  balance: string;
  note: string | null;
  /** The owner looked, and it was the same: nothing moved, so this is no operation. */
  confirms: boolean;
  /** The Spend that moved it: with its first entry, or with a later one, which corrects it. */
  spend?: { id: string | null; is: 'spend' | 'changed' | 'deleted' };
  /** On the line that `foldConfirmations` left for several: how many, and the day of the first. */
  confirmed?: { times: number; first: IsoDate };
}

/** A day of the month, and everything that moved on it. */
export interface MovementDay {
  day: IsoDate;
  /** The day's net change, signed. */
  subtotal: string;
  /** Newest first, as the journal reads. */
  movements: AccountMovement[];
}

/** One slice of the ring: everything that came from one origin, by magnitude. */
export interface OriginSlice {
  origin: MovementOrigin;
  /** Exact, unsigned. */
  amount: string;
  /** The same figure as a float, for drawing the arc only (ADR 0001). */
  value: number;
}

export interface AccountPeriod {
  /** The month this covers, as its first day. */
  from: IsoDate;
  to: IsoDate;
  /** Newest day first. */
  days: MovementDay[];
  /** What came in, what went out — both unsigned. */
  incoming: string;
  outgoing: string;
  /** `incoming + outgoing`: what the ring is a picture of. */
  turnover: string;
  /** `incoming − outgoing`: what the month did to the balance, `closing − opening`. */
  net: string;
  /** The balances the month began and ended with; nothing before the account's first entry. */
  opening: string;
  closing: string;
  /** The turnover split by origin, largest slice first. */
  byOrigin: OriginSlice[];
  /** Movements in the month, zero-sized ones included. */
  count: number;
  /** How many kinds of movement there were, by the same count: it says nothing of their size. */
  kinds: number;
}

/**
 * The whole month, from the account's journal. `anchor` is any day inside the
 * month — the screen holds one date and steps it by months.
 */
export function accountPeriod(entries: readonly BalanceEntryDto[], anchor: IsoDate): AccountPeriod {
  const from = firstOfMonth(anchor);
  const to = lastOfMonth(anchor);
  /* Sorted here rather than trusted: the order decides what every delta means. */
  const sorted = newestFirst(entries);

  /* The oldest comes last, and stays. */
  const firstOf = new Map(sorted.map((e) => [e.spendId, e.id]));
  const movements: AccountMovement[] = [];
  for (const [i, e] of sorted.entries()) {
    const day = localDay(e.recordedAt);
    if (day < from || day > to) continue;
    const before = sorted[i + 1];
    const delta = before ? new Decimal(e.amount).minus(before.amount) : new Decimal(e.amount);
    movements.push({
      id: e.id,
      day,
      recordedAt: e.recordedAt,
      origin: e.bySpend ? 'spend' : e.origin,
      delta: delta.toString(),
      balance: e.amount,
      note: e.note,
      confirms: isStated(e) && before !== undefined && delta.isZero(),
      ...(e.bySpend && {
        spend: {
          id: e.spendId ?? null,
          is: !e.spendId ? 'deleted' : firstOf.get(e.spendId) === e.id ? 'spend' : 'changed',
        },
      }),
    });
  }

  const standing = (until: (day: IsoDate) => boolean) =>
    sorted.find((e) => until(localDay(e.recordedAt)))?.amount ?? '0';

  let incoming = new Decimal(0);
  let outgoing = new Decimal(0);
  const byOrigin = new Map<MovementOrigin, Decimal>();
  for (const m of movements) {
    const d = new Decimal(m.delta);
    if (d.isPositive()) incoming = incoming.plus(d);
    else outgoing = outgoing.plus(d.abs());
    if (d.isZero()) continue;
    byOrigin.set(m.origin, (byOrigin.get(m.origin) ?? new Decimal(0)).plus(d.abs()));
  }

  return {
    from,
    to,
    days: groupByDay(movements),
    incoming: incoming.toString(),
    outgoing: outgoing.toString(),
    turnover: incoming.plus(outgoing).toString(),
    net: incoming.minus(outgoing).toString(),
    opening: standing((day) => day < from),
    closing: standing((day) => day <= to),
    byOrigin: [...byOrigin.entries()]
      .map(([origin, amount]) => ({ origin, amount: amount.toString(), value: amount.toNumber() }))
      .sort((a, b) => b.value - a.value || a.origin.localeCompare(b.origin)),
    count: movements.length,
    kinds: new Set(movements.map((m) => m.origin)).size,
  };
}

function groupByDay(movements: readonly AccountMovement[]): MovementDay[] {
  const days: MovementDay[] = [];
  for (const m of movements) {
    const last = days.at(-1);
    if (last?.day === m.day) last.movements.push(m);
    else days.push({ day: m.day, subtotal: '0', movements: [m] });
  }
  return days.map((d) => ({ ...d, subtotal: sum(d.movements) }));
}

const sum = (movements: readonly AccountMovement[]) =>
  movements.reduce((total, m) => total.plus(m.delta), new Decimal(0)).toString();

/**
 * The days as the list tells them: balances that were confirmed one after another
 * are one line, on the day of the newest and with its id, because that is the one
 * that can still be changed. An operation between two of them ends the line, so
 * does a note, which is the owner's own words. Only for the list: what the month
 * adds up to is counted from every entry.
 */
export function foldConfirmations(days: readonly MovementDay[]): MovementDay[] {
  let line: AccountMovement | undefined;
  const told = days.map((d) => ({
    ...d,
    movements: d.movements.flatMap((m) => {
      if (m.confirms && !m.note && line?.confirmed) {
        line.confirmed = { times: line.confirmed.times + 1, first: m.day };
        return [];
      }
      const row = m.confirms ? { ...m, confirmed: { times: 1, first: m.day } } : m;
      line = m.note ? undefined : row;
      return [row];
    }),
  }));
  return told.filter((d) => d.movements.length > 0);
}

/**
 * The list under the ring, narrowed to the slice that was picked. Subtotals are
 * re-added from what is left: a day heading that still counted the movements it
 * no longer shows would be the screen contradicting itself.
 */
export function movementDays(
  period: Pick<AccountPeriod, 'days'>,
  origin: MovementOrigin | null,
): MovementDay[] {
  if (!origin) return period.days;
  return period.days
    .map((d) => {
      const movements = d.movements.filter((m) => m.origin === origin);
      return { day: d.day, movements, subtotal: sum(movements) };
    })
    .filter((d) => d.movements.length > 0);
}

/**
 * The newest whole days that hold at least `count` operations, for a list that
 * opens the rest on demand. Everything, when only one would be left behind.
 */
export function firstDays(days: readonly MovementDay[], count: number): MovementDay[] {
  const size = (list: readonly MovementDay[]) => list.reduce((n, d) => n + d.movements.length, 0);
  let taken = 0;
  while (taken < days.length && size(days.slice(0, taken)) < count) taken += 1;
  return size(days.slice(taken)) > 1 ? days.slice(0, taken) : [...days];
}
