import type { DehydratedState } from '@tanstack/vue-query';
import type { PersistedClient } from '@tanstack/query-persist-client-core';
import { OFFLINE_KEY } from './pending-ids';

export const PERSIST_MAX_AGE = 7 * 24 * 3_600_000;

type Answer = DehydratedState['queries'][number];
type Version = Pick<Answer['state'], 'dataUpdateCount' | 'isInvalidated'>;

// Compare counters only within one tab. A fetch or setQueryData advances
// the counter even when two edits share a timestamp or the clock went back.
export function answerVersions(client: PersistedClient) {
  const versions = new Map<string, Version>();
  for (const { queryHash, queryKey, state } of client.clientState.queries) {
    if (queryKey[0] !== OFFLINE_KEY[0]) {
      const { dataUpdateCount, isInvalidated } = state;
      versions.set(queryHash, { dataUpdateCount, isInvalidated });
    }
  }
  return versions;
}

export function mergeAnswers(
  main: PersistedClient,
  stored: PersistedClient,
  sameOwner: boolean,
  affected: ReadonlySet<unknown>,
  held: Map<string, Version> = new Map(),
) {
  const cutoff = Date.now() - PERSIST_MAX_AGE;
  const answers = new Map<string, Answer>();
  if (sameOwner && main.buster === stored.buster && stored.timestamp >= cutoff) {
    for (const q of stored.clientState.queries) {
      if (q.queryKey[0] === OFFLINE_KEY[0] || q.state.data === undefined) continue;
      // The write could only patch lists in memory. An unseen variant
      // (e.g. transfers filtered by account) may still contain a deleted row.
      if (
        !held.has(q.queryHash) &&
        (affected.has(q.queryKey[0]) || !(q.state.dataUpdatedAt >= cutoff))
      )
        continue;
      answers.set(q.queryHash, q);
    }
  }
  // Start with disk, including its deletions. Apply only local changes.
  const removed = new Set(held.keys());
  for (const q of main.clientState.queries) {
    const before = held.get(q.queryHash);
    removed.delete(q.queryHash);
    if (
      !before ||
      before.dataUpdateCount !== q.state.dataUpdateCount ||
      before.isInvalidated !== q.state.isInvalidated
    )
      answers.set(q.queryHash, q);
  }
  for (const hash of removed) answers.delete(hash);
  return [...answers.values()];
}
