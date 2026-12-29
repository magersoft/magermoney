import type { InflowDto, UpdateInflowInput } from '@magermoney/contracts';
import { Decimal } from '@magermoney/domain';
import type { BalanceShift } from '@/modules/accounts/offline';

/**
 * The receipt as it will read once the edit lands, worked out the way the API
 * works it out: fields the edit leaves out keep their values, a receipt with no
 * Account carries no credited amount, and the credited amount stays as stored
 * only while neither the money nor the Account changed — otherwise it is what
 * was sent, or the receipt's own amount (the same currency; a cross-currency
 * edit always sends it). The realised rates are left for the refetch.
 */
export function editedInflow(row: InflowDto, input: UpdateInflowInput): InflowDto {
  const next: InflowDto = {
    ...row,
    ...(Object.fromEntries(
      Object.entries(input).filter(([, v]) => v !== undefined),
    ) as Partial<InflowDto>),
  };
  if (next.accountId === null) return { ...next, creditedAmount: null };
  const unchanged =
    next.accountId === row.accountId &&
    next.currency === row.currency &&
    new Decimal(next.amount).eq(row.amount);
  const creditedAmount =
    input.creditedAmount ?? (unchanged ? row.creditedAmount : null) ?? next.amount;
  return { ...next, creditedAmount };
}

/** What a receipt put on its Account: the credited amount, which is the receipt's own when currencies match. */
const creditOf = (row: InflowDto): { accountId: string; amount: string } | null =>
  row.accountId === null
    ? null
    : { accountId: row.accountId, amount: row.creditedAmount ?? row.amount };

/** How the balances move when a receipt goes from `before` to `after` — `null` when it is deleted. */
export function inflowShifts(before: InflowDto, after: InflowDto | null): BalanceShift[] {
  const was = creditOf(before);
  const is = after ? creditOf(after) : null;
  return [
    ...(was ? [{ accountId: was.accountId, by: new Decimal(was.amount).negated() }] : []),
    ...(is ? [{ accountId: is.accountId, by: new Decimal(is.amount) }] : []),
  ];
}

/** What the receipt has on its Account once the edit lands: nothing when it is on none. */
export function inflowMoves(seen: InflowDto, input: UpdateInflowInput): Record<string, string> {
  const credit = creditOf(editedInflow(seen, input));
  return credit ? { [credit.accountId]: credit.amount } : {};
}
