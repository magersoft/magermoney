import type { DehydratedState } from '@tanstack/vue-query';
import type { PersistedClient } from '@tanstack/query-persist-client-core';
import { OFFLINE_KEY } from './pending-ids';

// The same age limit applies on restore and when joining two tabs' answers.
export const PERSIST_MAX_AGE = 7 * 24 * 3_600_000;

type DehydratedQuery = DehydratedState['queries'][number];
type AnswerVersions = Map<
  string,
  Pick<DehydratedQuery['state'], 'dataUpdatedAt' | 'isInvalidated'>
>;

// Only local answers count as seen. Keep no private payloads in the baseline.
export function answerVersions(client: PersistedClient): AnswerVersions {
  const versions: AnswerVersions = new Map();
  for (const { queryHash, queryKey, state } of client.clientState.queries) {
    if (queryKey[0] !== OFFLINE_KEY[0])
      versions.set(queryHash, {
        dataUpdatedAt: state.dataUpdatedAt,
        isInvalidated: state.isInvalidated,
      });
  }
  return versions;
}

// Keep answers that only the other window fetched. A key this window had
// and removed is different from one it never saw. Likewise an unchanged
// local answer must not undo a removal already committed by a peer.
export function mergeAnswers(
  main: PersistedClient,
  stored: PersistedClient,
  sameOwner: boolean,
  held: AnswerVersions = new Map(),
) {
  const local = main.clientState.queries;
  const answers = new Map<string, DehydratedQuery>();
  if (
    sameOwner &&
    main.buster === stored.buster &&
    Date.now() - stored.timestamp <= PERSIST_MAX_AGE
  ) {
    for (const q of stored.clientState.queries) {
      if (
        q.queryKey[0] !== OFFLINE_KEY[0] &&
        q.state.data !== undefined &&
        Number.isFinite(q.state.dataUpdatedAt)
      )
        answers.set(q.queryHash, q);
    }
  }
  const keys = new Set(local.map((q) => q.queryHash));
  for (const [hash, before] of held) {
    const saved = answers.get(hash);
    if (!keys.has(hash) && saved && saved.state.dataUpdatedAt <= before.dataUpdatedAt)
      answers.delete(hash);
  }
  for (const q of local) {
    const hash = q.queryHash;
    if (q.queryKey[0] === OFFLINE_KEY[0]) continue;
    const saved = answers.get(hash);
    const before = held.get(hash);
    if (!saved) {
      if (before?.dataUpdatedAt !== q.state.dataUpdatedAt) answers.set(hash, q);
      continue;
    }
    const newest = q.state.dataUpdatedAt >= saved.state.dataUpdatedAt ? q : saved;
    // Invalidation doesn't advance dataUpdatedAt. Carry a new one even if
    // this window had older data. A later successful fetch can clear it.
    const invalidate =
      (q.state.isInvalidated && !before?.isInvalidated) ||
      (saved.state.isInvalidated && q.state.dataUpdatedAt === saved.state.dataUpdatedAt);
    answers.set(
      hash,
      invalidate ? { ...newest, state: { ...newest.state, isInvalidated: true } } : newest,
    );
  }
  return [...local.filter((q) => q.queryKey[0] === OFFLINE_KEY[0]), ...answers.values()];
}
