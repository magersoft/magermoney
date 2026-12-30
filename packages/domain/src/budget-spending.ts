import { ok, type Result } from 'neverthrow';
import type { Budget } from './budget.js';
import { firstOfMonth, lastOfMonth } from './calendar.js';
import type { CurrencyMismatchError } from './errors.js';
import { Money } from './money.js';
import { planPeriod } from './plan-progress.js';
import type { IsoDate } from './rate.js';
import { sideOfClose, type ClosedSnapshot, type Snapshot } from './snapshot.js';

/** A Spend as far as a Budget knows it. */
export interface SpendUnderBudget {
  /** Null for one recorded under no Budget: then there is no `budgetAmount` either. */
  budgetId: string | null;
  /** In the currency of the Budget, at the rate of `spentOn`, as the server wrote it. */
  budgetAmount: Money | null;
  spentOn: IsoDate;
  /** The moment it was recorded, ISO. */
  createdAt: string;
}

/** What the limit of a Budget is for. */
export interface BudgetPeriod {
  from: IsoDate;
  /** The day the next close is due, or the last one of the calendar month. */
  to: IsoDate;
  /** `to` has passed and the month is not closed: Spends still add up against the same limit. */
  late: boolean;
  /** The close it began with; null while no month was closed in the app. */
  close: Pick<ClosedSnapshot, 'takenOn' | 'takenAt'> | null;
}

/** The Plan period (`planPeriod`), or the calendar month until a month is closed in the app. */
export function budgetPeriod(snapshots: readonly Snapshot[], today: IsoDate): BudgetPeriod {
  const previous = snapshots.at(-1);
  if (previous?.kind !== 'closed')
    return { from: firstOfMonth(today), to: lastOfMonth(today), late: false, close: null };
  const { from, to } = planPeriod(previous.takenOn);
  return { from, to, late: today > to, close: previous };
}

/**
 * Whether a Spend counts against the limit now. Its day decides, whenever it was
 * recorded; on the day of the close, the moment it was recorded, and where nobody
 * can say it counts, so less is left and not more. When Free goes by is another
 * question (`SpendOnAccount`).
 */
export function isInBudgetPeriod(
  spend: Pick<SpendUnderBudget, 'spentOn' | 'createdAt'>,
  period: BudgetPeriod,
): boolean {
  const { from, to, close } = period;
  if (!close) return spend.spentOn >= from && spend.spentOn <= to;
  const { spentOn: on, createdAt } = spend;
  return sideOfClose(close, { on, createdAt, movesBalance: false }) !== 'before';
}

export interface BudgetSpending {
  recorded: Money;
  /** The limit less what is recorded; negative when it is exceeded. */
  left: Money;
  over: boolean;
}

/**
 * How much is recorded under a Budget in the period and how much is left of its
 * limit, in its own currency. An error when a Spend is in another one: the server
 * keeps the currency of a Budget with Spends, so one of the two lists is an old one.
 */
export function budgetSpending(
  budget: Pick<Budget, 'id' | 'monthlyLimit'>,
  spends: readonly SpendUnderBudget[],
  period: BudgetPeriod,
): Result<BudgetSpending, CurrencyMismatchError> {
  const { id, monthlyLimit: limit } = budget;
  return spends
    .filter((s) => s.budgetId === id && isInBudgetPeriod(s, period))
    .reduce<Result<Money, CurrencyMismatchError>>(
      (sum, s) => sum.andThen((x) => x.add(s.budgetAmount!)),
      ok(Money.zero(limit.currency)),
    )
    .andThen((recorded) =>
      limit.subtract(recorded).map((left) => ({ recorded, left, over: left.isNegative() })),
    );
}
