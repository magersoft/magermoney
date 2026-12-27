import type { BudgetDto } from '@magermoney/contracts';
import {
  Money,
  isActiveOn,
  type Budget,
  type CurrencyRegistry,
  type IsoDate,
  type RateTable,
} from '@magermoney/domain';
import { toBudget } from '../domain/mappers';

export interface BudgetSummary {
  active: Budget[];
  /** Not started yet, the nearest first. In no total. */
  later: Budget[];
  ended: Budget[];
  /** Sum of active monthly limits in the display currency. */
  total: Money;
  unconvertible: Budget[];
  /**
   * The month by category: every active budget the rates can
   * price, its limit in the display currency, largest first. They add up to
   * `total`; what could not be priced is in `unconvertible`, not here as zero.
   */
  slices: BudgetSlice[];
}

export interface BudgetSlice {
  budget: Budget;
  /** The monthly limit converted into the display currency. */
  limit: Money;
}

/** Pure: the Budgets segment. Undefined while rates or the display currency are missing. */
export function summariseBudgets(
  dtos: readonly BudgetDto[],
  table: RateTable | undefined,
  registry: CurrencyRegistry,
  display: string,
  today: IsoDate,
): BudgetSummary | undefined {
  const currency = registry.get(display);
  if (!table || currency.isErr()) return undefined;
  const all = dtos.map((d) => toBudget(d, registry));
  /* Today's, by the rule of every plan figure (CONTEXT.md, Active period). */
  const active = all
    .filter((b) => isActiveOn(b, today))
    .sort((a, b) => a.name.localeCompare(b.name));
  let total = Money.zero(currency.value);
  const unconvertible: Budget[] = [];
  const slices: BudgetSlice[] = [];
  for (const b of active) {
    const c = table.convert(b.monthlyLimit, display);
    if (c.isErr()) unconvertible.push(b);
    else {
      total = total.add(c.value)._unsafeUnwrap();
      slices.push({ budget: b, limit: c.value });
    }
  }
  /* The list is read from the biggest limit. `active` is already by name, and
   * the sort is stable, so a tie keeps that order between renders. */
  slices.sort((a, b) => b.limit.amount.comparedTo(a.limit.amount));
  return {
    active,
    later: all
      .filter((b) => b.activeFrom > today)
      .sort((a, b) => a.activeFrom.localeCompare(b.activeFrom) || a.name.localeCompare(b.name)),
    ended: all.filter((b) => b.activeTo !== null && b.activeTo < today),
    total,
    unconvertible,
    slices,
  };
}
