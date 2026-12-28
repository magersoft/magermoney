import type { InflowDto, InflowsQuery } from '@magermoney/contracts';
import type { InflowDeps } from './create-inflow.js';
import { realisedRateOf } from './credit.js';
import { toInflowDto } from './dto.js';
import type { InflowRow } from './inflow-repository.js';

export const listInflows =
  (deps: InflowDeps) =>
  async (userId: string, query: InflowsQuery): Promise<InflowDto[]> => {
    const [rows, toDto] = await Promise.all([
      deps.repos.inflows.list(userId, query),
      answering(deps, userId),
    ]);
    return rows.map(toDto);
  };

export const getInflow =
  (deps: InflowDeps) =>
  async (userId: string, id: string): Promise<InflowDto | null> => {
    const row = await deps.repos.inflows.findById(userId, id);
    return row ? (await answering(deps, userId))(row) : null;
  };

/** The rate of a credit needs the currency of the account it went to. */
async function answering(deps: InflowDeps, userId: string) {
  const accounts = await deps.repos.accounts.list(userId);
  const currencyOf = new Map(accounts.map((a) => [a.id, a.currency]));
  return (r: InflowRow) =>
    toInflowDto(
      r,
      realisedRateOf(r, deps.registry, r.accountId ? (currencyOf.get(r.accountId) ?? null) : null),
    );
}
