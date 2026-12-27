import type { MonthResult } from '@magermoney/domain';

/** What could not be priced, by the names the person knows them by. */
export interface Unpriced {
  accounts: string[];
  /** The sources of the receipts left out of the Inflows. */
  inflows: string[];
}

/**
 * The names behind a month's `unconvertible` ids: the accounts by their own
 * names, the receipts by their sources', each named once. An id whose list has
 * not arrived names nothing.
 */
export function unpricedNames(
  ids: Pick<MonthResult['unconvertible'], 'accounts' | 'inflows'>,
  lists: {
    accounts: readonly { id: string; name: string }[];
    sources: readonly { id: string; name: string }[];
    inflows: readonly { id: string; incomeSourceId: string }[];
  },
): Unpriced {
  const accountName = new Map(lists.accounts.map((a) => [a.id, a.name]));
  const sourceName = new Map(lists.sources.map((s) => [s.id, s.name]));
  const sourceOf = new Map(lists.inflows.map((f) => [f.id, f.incomeSourceId]));
  const names = (list: (string | undefined)[]) => [
    ...new Set(list.filter((n): n is string => n !== undefined)),
  ];
  return {
    accounts: names(ids.accounts.map((id) => accountName.get(id))),
    inflows: names(ids.inflows.map((id) => sourceName.get(sourceOf.get(id) ?? ''))),
  };
}

/**
 * The names of the accounts a month lists by id — the ones archived with money
 * on them (`leftAccounts`). An account whose list has not arrived names nothing.
 */
export function accountNames(
  ids: readonly string[],
  accounts: readonly { id: string; name: string }[],
): string[] {
  const name = new Map(accounts.map((a) => [a.id, a.name]));
  return [...new Set(ids.flatMap((id) => name.get(id) ?? []))];
}
