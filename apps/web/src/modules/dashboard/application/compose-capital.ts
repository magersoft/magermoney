import { Money, type Account, type Currency, type RateTable } from '@magermoney/domain';

/** The id of the part that is not a currency: the things owned beside the accounts. */
export const ASSETS = 'assets';

/** One part of the capital: a currency with everything held in it, or the owned things. */
export interface CapitalPart {
  /** The currency's code, or `ASSETS`. */
  id: string;
  currency: Currency | null;
  /** What is held, in the currency itself. The owned things have no one currency. */
  held: Money | null;
  /** The same in the display currency. */
  value: Money;
  accounts: number;
  /** Of everything that has a size, 0..1. */
  share: Money['amount'];
}

export interface CapitalComposition {
  /** Largest first, the owned things last. */
  parts: CapitalPart[];
  /** Currencies in which more is owed than held: they have no size to draw, so they are said. */
  owed: Money[];
}

/**
 * What the headline number is made of. The shares are of what is held, so they
 * add up to one whole; a currency in debt lowers the capital and has no share
 * of it. A currency without a rate is in neither: the headline leaves it out
 * and the screen names it.
 */
export function composeCapital(
  accounts: readonly Account[],
  owned: Money,
  table: RateTable,
  display: Currency,
): CapitalComposition {
  const byCode = new Map<string, { held: Money; accounts: number }>();
  for (const a of accounts) {
    if (a.archived) continue;
    const { code } = a.balance.currency;
    const sofar = byCode.get(code);
    byCode.set(code, {
      held: sofar ? sofar.held.add(a.balance)._unsafeUnwrap() : a.balance,
      accounts: (sofar?.accounts ?? 0) + 1,
    });
  }

  const owed: Money[] = [];
  const sized: Omit<CapitalPart, 'share'>[] = [];
  for (const [code, { held, accounts: count }] of byCode) {
    if (held.isZero()) continue;
    if (held.isNegative()) {
      owed.push(held);
      continue;
    }
    table.convert(held, display.code).map((value) => {
      sized.push({ id: code, currency: held.currency, held, value, accounts: count });
    });
  }
  sized.sort((a, b) => b.value.amount.comparedTo(a.value.amount));
  if (!owned.isZero() && !owned.isNegative())
    sized.push({ id: ASSETS, currency: null, held: null, value: owned, accounts: 0 });

  const whole = sized.reduce((sum, p) => sum.plus(p.value.amount), Money.zero(display).amount);
  return {
    parts: sized.map((p) => ({ ...p, share: p.value.amount.dividedBy(whole) })),
    owed,
  };
}
