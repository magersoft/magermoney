import type { QueryClient } from '@tanstack/vue-query';
import type { SpendDto } from '@magermoney/contracts';
import { addDays, type IsoDate } from '@magermoney/domain';
import { ACCOUNTS_KEY } from '@/modules/accounts';
import { isReplayed } from '@/shared/api/replayed';
import { NO_BUDGET, type SpendsSince, type SpendsUnder } from '../infrastructure/spends-api';

/**
 * Under the key of the accounts, so that whatever reads the balances again reads the
 * Spends too: a new balance beside an old list of what was bought would pass a purchase
 * for a charge that has gone.
 */
export const SPENDS_KEY = [...ACCOUNTS_KEY, 'spends'] as const;
export const spendsSinceKey = (since: SpendsSince) => [...SPENDS_KEY, since] as const;
export const spendsUnderKey = (budgetId: string) => [...SPENDS_KEY, { budgetId }] as const;
export const spendKey = (id: string) => [...SPENDS_KEY, 'one', id] as const;

/**
 * The Spends of a day or later, or learnt of since it began. A day earlier: there it may
 * still be the day before in Greenwich.
 */
export const spendsFrom = (day: IsoDate): SpendsSince => ({
  from: day,
  knownAfter: `${addDays(day, -1)}T00:00:00.000Z`,
});

const newestFirst = (a: SpendDto, b: SpendDto) =>
  b.spentOn.localeCompare(a.spentOn) ||
  Date.parse(b.createdAt) - Date.parse(a.createdAt) ||
  b.createdAt.localeCompare(a.createdAt);

/** Whether a list asked for like this has the Spend. */
const holds = (asked: SpendsSince | SpendsUnder, { spentOn, knownAt, budgetId }: SpendDto) =>
  'budgetId' in asked
    ? asked.budgetId === (budgetId ?? NO_BUDGET)
    : spentOn >= asked.from || Date.parse(knownAt) >= Date.parse(asked.knownAfter);

const lists = (client: QueryClient) =>
  client
    .getQueryCache()
    .findAll({ queryKey: SPENDS_KEY, predicate: (q) => q.queryKey[2] !== 'one' });

/** Puts what the server has answered with into every list it belongs in, and out of the others. */
export function putSpend(client: QueryClient, spend: SpendDto): void {
  if (isReplayed(spend)) return;
  for (const { queryKey } of lists(client))
    client.setQueryData<SpendDto[]>(queryKey, (list) => {
      if (!list) return undefined;
      const rest = list.filter((s) => s.id !== spend.id);
      return holds(queryKey[2] as SpendsSince | SpendsUnder, spend)
        ? [...rest, spend].sort(newestFirst)
        : rest;
    });
  client.setQueryData<SpendDto>(spendKey(spend.id), spend);
}

/** Takes a deleted one out of all of them. */
export function dropSpend(client: QueryClient, id: string): void {
  for (const { queryKey } of lists(client))
    client.setQueryData<SpendDto[]>(queryKey, (list) => list?.filter((s) => s.id !== id));
}

/**
 * The Spends under one Budget, or none, as the freshest list of the last weeks has them:
 * its own part from there, and what is older than it from `list`, which was read `at`.
 */
export function fresherSpends(
  client: QueryClient,
  budgetId: string,
  list: SpendDto[],
  at: number,
): SpendDto[] {
  const [freshest] = lists(client)
    .filter(({ queryKey, state }) => {
      const asked = queryKey[2] as SpendsSince | SpendsUnder;
      return 'from' in asked && state.status === 'success' && state.dataUpdatedAt > at;
    })
    .sort((a, b) => b.state.dataUpdatedAt - a.state.dataUpdatedAt);
  if (!freshest) return list;
  const since = freshest.queryKey[2] as SpendsSince;
  const recent = freshest.state.data as SpendDto[];
  const has = new Set(recent.map((s) => s.id));
  return [
    ...recent.filter((s) => holds({ budgetId }, s)),
    ...list.filter((s) => !has.has(s.id) && !holds(since, s)),
  ].sort(newestFirst);
}

/** One that some list has, with when that list was read. */
export function listedSpend(client: QueryClient, id: string) {
  for (const { state } of lists(client)) {
    const found = (state.data as SpendDto[] | undefined)?.find((s) => s.id === id);
    if (found) return { found, at: state.dataUpdatedAt };
  }
  return undefined;
}
