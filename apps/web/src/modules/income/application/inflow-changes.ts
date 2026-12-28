import type { InflowDto, UpdateInflowInput } from '@magermoney/contracts';

export interface InflowFields {
  amount: string;
  /** The account the person chose, `null` for none; `undefined` while they have not touched it. */
  accountId: string | null | undefined;
  /** What reached the account in its own currency; `undefined` where there is one currency, or it is not known yet. */
  creditedAmount: string | undefined;
  /** `undefined` while the person has not touched it. */
  receivedOn: string | undefined;
  realisedRateToUsd: string | null;
  note: string | null;
}

/**
 * What the person has changed, and nothing else: a field left out keeps on the
 * server what it holds there, so an old list on the device cannot move money.
 * A new amount, or another account, takes the credited amount along: the server
 * does not work it out across currencies.
 */
export function inflowChanges(before: InflowDto, now: InflowFields): UpdateInflowInput {
  const amount = now.amount === before.amount ? {} : { amount: now.amount };
  const account =
    now.accountId === undefined || now.accountId === before.accountId
      ? {}
      : { accountId: now.accountId };
  const money = { ...amount, ...account };
  return {
    ...money,
    ...(now.creditedAmount !== undefined &&
    (Object.keys(money).length > 0 || now.creditedAmount !== before.creditedAmount)
      ? { creditedAmount: now.creditedAmount }
      : {}),
    ...(now.receivedOn === undefined ? {} : { receivedOn: now.receivedOn }),
    ...(now.realisedRateToUsd === before.realisedRateToUsd
      ? {}
      : { realisedRateToUsd: now.realisedRateToUsd }),
    ...(now.note === before.note ? {} : { note: now.note }),
  };
}
