import type { TransferDto, TransfersQuery } from '@magermoney/contracts';
import type { TransferDeps } from './create-transfer.js';
import { toTransferDto } from './dto.js';
import type { TransferRow } from './transfer-repository.js';

export const listTransfers =
  (deps: TransferDeps) =>
  async (userId: string, query: TransfersQuery): Promise<TransferDto[]> => {
    const [rows, toDto] = await Promise.all([
      deps.repos.transfers.list(userId, query.limit, query.before, query.accountId),
      answering(deps, userId),
    ]);
    return rows.map(toDto);
  };

export const getTransfer =
  (deps: TransferDeps) =>
  async (userId: string, id: string): Promise<TransferDto | null> => {
    const row = await deps.repos.transfers.findById(userId, id);
    return row ? (await answering(deps, userId))(row) : null;
  };

/** The rate and the fee of a transfer need the currencies of its two accounts. */
async function answering(deps: TransferDeps, userId: string) {
  const accounts = await deps.repos.accounts.list(userId);
  const currencyOf = (id: string) =>
    deps.registry
      .get(accounts.find((a) => a.id === id)?.currency ?? '')
      .unwrapOr({ code: '?', kind: 'fiat' as const, scale: 2 });
  return (r: TransferRow) =>
    toTransferDto(r, currencyOf(r.fromAccountId), currencyOf(r.toAccountId));
}
