import { onScopeDispose, shallowRef, type Ref } from 'vue';
import type { Query, QueryClient } from '@tanstack/vue-query';
import type { SpendDto } from '@magermoney/contracts';
import { addDays, type IsoDate } from '@magermoney/domain';
import { ACCOUNTS_KEY } from '@/modules/accounts';
import { isReplayed } from '@/shared/api/replayed';
import {
  NO_BUDGET,
  resumeSpendReads,
  type SpendList,
  type SpendsSince,
  type SpendsUnder,
} from '../infrastructure/spends-api';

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

/** Earlier releases cached just the rows. */
type Cached = SpendList | SpendDto[];
export function startedAt({ state }: Query): number {
  const data = state.data as Cached | undefined;
  return Array.isArray(data) ? 0 : (data?.startedAt ?? 0);
}

/** A list is as old as its last reading, whatever is written into it: which one is the later goes by that. */
const write = (
  client: QueryClient,
  { queryKey, state }: Query,
  next: (list: SpendDto[]) => SpendDto[],
) =>
  client.setQueryData<Cached>(
    queryKey,
    (data) => {
      if (!data) return;
      return Array.isArray(data) ? next(data) : { ...data, items: next(data.items) };
    },
    { updatedAt: state.dataUpdatedAt },
  );

/** Puts what the server has answered with into every list it belongs in, and out of the others. */
export function putSpend(client: QueryClient, spend: SpendDto): void {
  if (isReplayed(spend)) return;
  for (const query of lists(client))
    write(client, query, (list) => {
      const rest = list.filter((s) => s.id !== spend.id);
      return holds(query.queryKey[2] as SpendsSince | SpendsUnder, spend)
        ? [...rest, spend].sort(newestFirst)
        : rest;
    });
  client.setQueryData<SpendDto>(spendKey(spend.id), spend);
}

/** Takes a deleted one out of all of them. */
export function dropSpend(client: QueryClient, id: string): void {
  for (const query of lists(client))
    write(client, query, (list) => list.filter((s) => s.id !== id));
}

/** The lists that have come, the ones read longer ago first. */
const readLists = (client: QueryClient) =>
  lists(client)
    .filter(({ state }) => state.data !== undefined)
    .sort((a, b) => startedAt(a) - startedAt(b) || a.state.dataUpdatedAt - b.state.dataUpdatedAt)
    .map(({ queryKey, state }) => {
      const data = state.data as Cached;
      return { queryKey, items: Array.isArray(data) ? data : data.items, at: state.dataUpdatedAt };
    });

/**
 * What a list asked for like this has, as everything read by now knows it. The lists of the
 * period and of one Budget are read at different times, and each is right about its own
 * part when it was read: the later one replaces that part of the earlier ones. So one Spend
 * is the same on the tab and on the page of its Budget, whichever of them was read last.
 */
export function latestSpends(client: QueryClient, asked: SpendsSince | SpendsUnder): SpendDto[] {
  const known = new Map<string, SpendDto>();
  for (const { queryKey, items } of readLists(client)) {
    for (const s of known.values())
      if (holds(queryKey[2] as SpendsSince | SpendsUnder, s)) known.delete(s.id);
    for (const s of items) known.set(s.id, s);
  }
  return [...known.values()].filter((s) => holds(asked, s)).sort(newestFirst);
}

/** Changes whenever one of the lists does: the cache itself is not reactive. */
export function useListsVersion(client: QueryClient): Readonly<Ref<number>> {
  resumeSpendReads(Math.max(0, ...lists(client).map(startedAt)));
  const version = shallowRef(0);
  onScopeDispose(
    client.getQueryCache().subscribe((event) => {
      if (event.type === 'updated' && event.action.type !== 'success') return;
      if (event.type.startsWith('observer')) return;
      if (event.query.queryKey[1] === SPENDS_KEY[1]) version.value += 1;
    }),
  );
  return version;
}

/** One that some list has, from the one read last, with when that was. */
export function listedSpend(client: QueryClient, id: string) {
  for (const { items, at } of readLists(client).reverse()) {
    const found = items.find((s) => s.id === id);
    if (found) return { found, at };
  }
  return undefined;
}
