import type { TransferDto, UpdateTransferInput } from '@magermoney/contracts';
import { Decimal } from '@magermoney/domain';

export interface TransferFields {
  sent: string;
  received: string;
  /** Empty for none. */
  fee: string;
}

/**
 * What the person has changed about the money, and nothing else. What arrived is
 * worked out from what was sent only for a new fee, and only where both accounts
 * are known to be kept in one currency: `currencies` is `undefined` until the
 * list has them both. Left out, the server keeps it: the fee within one
 * currency, the amount that arrived across two.
 */
export function transferChanges(
  before: TransferDto,
  { sent, received, fee }: TransferFields,
  currencies: 'one' | 'two' | undefined,
): UpdateTransferInput {
  const amountSent = sent === before.amountSent ? {} : { amountSent: sent };
  if (currencies === 'two')
    return received === before.amountReceived
      ? amountSent
      : { ...amountSent, amountReceived: received };
  if (currencies === undefined || fee === (before.fee ?? '')) return amountSent;
  return {
    amountSent: sent,
    amountReceived: fee === '' ? sent : new Decimal(sent).minus(fee).toFixed(),
  };
}
