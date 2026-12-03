import type { QueryClient } from '@tanstack/vue-query';
import { OFFLINE_KEY, PENDING_IDS_KEY } from './pending-ids';
import { ownerOf, UNSAVED_KEY, type UnsavedWrite } from './unsaved-writes';

/**
 * Whose the cache on this device is: the id of the person it was last claimed
 * for. Under `OFFLINE_KEY`, so it is persisted, cleared at sign-out and carried
 * across an app update with the parked writes it vouches for. Stored on the
 * device: it must never change.
 */
export const CACHE_OWNER_KEY = [...OFFLINE_KEY, 'owner'] as const;

/**
 * Makes the cache the signed-in person's before anything in it is shown or sent.
 *
 * Only an explicit sign-out clears the cache. A session that lapsed leaves it
 * all behind — the answers, the writes parked offline, the unsaved list — for
 * the person it belonged to (ADR 0011). Whoever signs in next is either that
 * person, and nothing changes, or someone else, and then nothing of the
 * previous person's may reach their screen or travel under their token: the
 * cached answers, the writes, the unsaved list and the pending ids all go. A
 * write already sent goes too, and so does what it would do with its answer.
 *
 * A cache that does not say whose it is was written before owners were kept.
 * Its answers go — they may be anyone's, and are fetched again — but a write
 * says whose it is, so the person's own writes and unsaved entries stay, and so
 * do the pending ids an edit queued behind their create resolves its row with.
 *
 * Must run after the persisted cache is restored: a claim made on the empty
 * cache would be overwritten by the stored owner, or outlive the stored answers.
 *
 * Says whether the cache changed hands — someone else's, or nobody knows whose
 * — so that the caller can forget what the previous account left outside it.
 */
export function claimCache(qc: QueryClient, userId: string): boolean {
  const owner = qc.getQueryData<string>(CACHE_OWNER_KEY);
  if (owner === userId) return false;

  qc.removeQueries({ predicate: ({ queryKey }) => queryKey[0] !== OFFLINE_KEY[0] });
  const mutations = qc.getMutationCache();
  for (const m of mutations.getAll())
    if (ownerOf(m.state.variables) !== userId) {
      /*
       * A write already on its way comes back whatever the cache does: its
       * answer, or the refusal it would roll back on, is the previous person's,
       * and so is what its screen meant to do with it (ADR 0017).
       */
      m.setOptions({
        ...m.options,
        onSuccess: undefined,
        onError: undefined,
        onSettled: undefined,
      });
      mutations.remove(m);
    }
  if (qc.getQueryData(UNSAVED_KEY) !== undefined)
    qc.setQueryData<UnsavedWrite[]>(UNSAVED_KEY, (list = []) =>
      list.filter((w) => ownerOf(w.variables) === userId),
    );
  if (owner !== undefined) qc.removeQueries({ queryKey: PENDING_IDS_KEY, exact: true });

  qc.setQueryData(CACHE_OWNER_KEY, userId);
  return true;
}
