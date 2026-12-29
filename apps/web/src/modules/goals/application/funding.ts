import {
  allocateGoals,
  goalPriority,
  type CurrencyRegistry,
  type Goal,
  type RateTable,
} from '@magermoney/domain';
import type { AccountDto } from '@magermoney/contracts';
import { toAccount } from '@/modules/accounts';

export type FundingGoal = Goal & { issue?: string; basis?: string };
export const links = (a: AccountDto) => a.goalIds ?? (a.goalId ? [a.goalId] : []);
export const toggleGoal = (a: AccountDto, id: string) =>
  links(a).includes(id) ? links(a).filter((g) => g !== id) : [...links(a), id].sort();

export function splitOf(
  goals: readonly FundingGoal[],
  accounts: readonly AccountDto[],
  table: RateTable,
  registry: CurrencyRegistry,
) {
  return allocateGoals(
    goals
      .filter((g) => !g.archivedAt)
      .map((g) => ({ id: g.id, sortOrder: g.sortOrder, target: g.issue ? null : g.target })),
    accounts
      .filter((a) => !a.archivedAt)
      .map((a) => ({ id: a.id, balance: toAccount(a, registry).balance, goalIds: links(a) })),
    table,
  );
}

/** Shared money depends on the other claimants' own accounts too. Do not fetch
 * unrelated journals, or make one missing balance spoil every goal's pace. */
export function connected(
  id: string,
  accounts: readonly AccountDto[],
  goals: readonly FundingGoal[],
) {
  const ids = new Set([id]);
  const ordered = [...goals].filter((g) => !g.archivedAt).sort(goalPriority);
  const active = accounts.filter((a) => !a.archivedAt);
  let size;
  do {
    size = ids.size;
    for (const a of active) {
      const owners = ordered.filter((g) => links(a).includes(g.id));
      const last = owners.findLastIndex((g) => ids.has(g.id));
      if (last > 0) for (const g of owners.slice(0, last)) ids.add(g.id);
    }
  } while (ids.size > size);
  return active.filter((a) => links(a).some((g) => ids.has(g)));
}
