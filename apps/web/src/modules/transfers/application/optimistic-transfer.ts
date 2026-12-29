import type { TransferDto, UpdateTransferInput } from '@magermoney/contracts';
import { Decimal } from '@magermoney/domain';
import type { BalanceShift } from '@/modules/accounts/offline';

/**
 * The transfer as it will read once the edit lands, worked out the way the API
 * works it out. Between two accounts in one currency the fee is kept: a new
 * amount sent moves what arrived with it, unless what arrived was sent too.
 * Between currencies each side keeps its own amount until it is sent. The
 * Accounts of a transfer never change. The realised rate is left for the refetch.
 */
export function editedTransfer(row: TransferDto, input: UpdateTransferInput): TransferDto {
  const sameCurrency = row.fee !== null;
  const amountSent = input.amountSent ?? row.amountSent;
  const keptFee = new Decimal(row.amountSent).minus(row.amountReceived);
  const amountReceived =
    input.amountReceived ??
    (input.amountSent !== undefined && sameCurrency
      ? new Decimal(amountSent).minus(keptFee).toFixed()
      : row.amountReceived);
  return {
    ...row,
    amountSent,
    amountReceived,
    occurredAt: input.occurredAt ?? row.occurredAt,
    note: input.note === undefined ? row.note : input.note,
    fee: sameCurrency ? new Decimal(amountSent).minus(amountReceived).toFixed() : null,
  };
}

/**
 * How the two balances move when a transfer goes from `before` to `after` —
 * `null` when it is deleted: the sending Account gets back what left it and
 * loses what leaves it now, the receiving one the other way round.
 */
export function transferShifts(before: TransferDto, after: TransferDto | null): BalanceShift[] {
  const sent = new Decimal(before.amountSent).minus(after?.amountSent ?? '0');
  const received = new Decimal(after?.amountReceived ?? '0').minus(before.amountReceived);
  return [
    { accountId: before.fromAccountId, by: sent },
    { accountId: before.toAccountId, by: received },
  ];
}

/** What the transfer has on both Accounts once the edit lands, with a sign. */
export function transferMoves(
  seen: TransferDto,
  input: UpdateTransferInput,
): Record<string, string> {
  const { fromAccountId, toAccountId, amountSent, amountReceived } = editedTransfer(seen, input);
  return { [fromAccountId]: `-${amountSent}`, [toAccountId]: amountReceived };
}
