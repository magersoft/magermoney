import type { BalanceEntryDto } from '@magermoney/contracts';

/**
 * Newest first. Entries of one moment keep the order the API has given them in: which of
 * them was written last, and so holds the balance, is known to it alone (TASK-182).
 */
export const newestFirst = (entries: readonly BalanceEntryDto[]): BalanceEntryDto[] =>
  [...entries].sort((a, b) => b.recordedAt.localeCompare(a.recordedAt));

export const oldestFirst = (entries: readonly BalanceEntryDto[]): BalanceEntryDto[] =>
  newestFirst(entries).reverse();
