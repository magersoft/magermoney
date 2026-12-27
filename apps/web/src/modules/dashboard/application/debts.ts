import type { Account, Money } from '@magermoney/domain';

/**
 * The currencies in which more is owed than held, each with what is owed. The
 * headline has them subtracted already, and a total alone would not say so. A
 * debt covered by money in the same currency is not one here.
 */
export function debtsOf(accounts: readonly Account[]): Money[] {
  const held = new Map<string, Money>();
  for (const { archived, balance } of accounts) {
    if (archived) continue;
    const sofar = held.get(balance.currency.code);
    held.set(balance.currency.code, sofar ? sofar.add(balance)._unsafeUnwrap() : balance);
  }
  return [...held.values()].filter((m) => m.isNegative());
}
