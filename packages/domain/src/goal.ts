import type { Account } from './account.js';
import { Money } from './money.js';
import type { MarkColor } from './mark.js';
import type { IsoDate } from './rate.js';
import type { RateTable } from './rate-table.js';

import type Decimal from 'decimal.js';

/** A split never rounds up. The last fraction of one account unit cannot be saved. */
export const coversTarget = (short: Decimal, unit?: Decimal): boolean =>
  short.lte(0) || (unit !== undefined && short.lt(unit));

export interface Goal {
  id: string;
  name: string;
  /** One emoji, or null to show the first letter of the name. */
  icon: string | null;
  color: MarkColor | null;
  /** The amount to reach, in the goal's own currency. */
  target: Money;
  targetDate: IsoDate | null;
  achievedAt: string | null;
  archivedAt: string | null;
  sortOrder: number;
}

export interface GoalProgress {
  funded: Money;
  /** Never negative: an overfunded goal needs nothing more. */
  remaining: Money;
  /** 0..1, clamped, for a progress bar. */
  ratio: number;
  /** Linked accounts today's rates cannot price. Listed, never counted as zero. */
  unconvertible: Account[];
  /** Linked accounts nobody has written a balance for. Nothing is known of their money, so it is not zero either. */
  unwritten: Account[];
  /** Linked accounts in the archive. Out of `funded`, as they are out of what is on the accounts. */
  archived: Account[];
}

/**
 * What a Goal holds: the balances of the Accounts linked to it, converted into
 * the Goal's currency. The conversion can fail for a currency with no rate
 * today — that Account is reported rather than silently dropped, exactly as
 * `totalCapital` reports it. An archived Account stays linked and counts for
 * nothing: a Goal never holds money that is not on the accounts.
 */
export function goalProgress(
  goal: Goal,
  accounts: readonly Account[],
  table: RateTable,
  /** Which of them have no balance yet: an Account carries zero then, and cannot say so itself. */
  unwritten: readonly string[] = [],
  rounding?: Money,
): GoalProgress {
  const currency = goal.target.currency;
  const linked = accounts.filter((a) => !a.archived);
  let funded = Money.zero(currency);
  const unconvertible: Account[] = [];
  for (const a of linked) {
    const converted = table.convert(a.balance, currency.code);
    if (converted.isErr()) {
      unconvertible.push(a);
      continue;
    }
    funded = funded.add(converted.value)._unsafeUnwrap();
  }
  const short = goal.target.amount.minus(funded.amount);
  const met = coversTarget(short, rounding?.amount);
  const remaining = Money.of(met ? 0 : short, currency);
  const ratio =
    met || goal.target.amount.isZero()
      ? 1
      : Math.min(1, funded.amount.div(goal.target.amount).toNumber());
  return {
    funded,
    remaining,
    ratio: Math.max(0, ratio),
    unconvertible,
    unwritten: linked.filter((a) => unwritten.includes(a.id)),
    archived: accounts.filter((a) => a.archived),
  };
}

/**
 * Whether the target is all there. An Account without a Rate can only add to
 * it, unless it is a debt: how much that takes back is not known.
 */
export const goalReached = ({ remaining, unconvertible }: GoalProgress): boolean =>
  /* Rates leave tails: a part of a cent is not something to save up for. */
  remaining.round().isZero() && !unconvertible.some((a) => a.balance.amount.lt(0));
