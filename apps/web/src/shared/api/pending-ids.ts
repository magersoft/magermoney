import type { QueryClient } from '@tanstack/vue-query';

/**
 * What the offline queue keeps for itself in the query cache. Unlike a cached
 * answer it is fetched from nowhere and cannot be fetched again, so it crosses
 * an app update together with the parked writes (`across-releases.ts`). Stored
 * in IndexedDB: it must never change.
 */
export const OFFLINE_KEY = ['offline'] as const;

/**
 * A row created offline is on screen before the server has seen it, under an
 * id the device made up. A person can open it and fix a typo, or delete it, and
 * that edit is parked behind the create in the same queue. By the time it goes
 * out the create has answered, and the edit has to name the row by the id the
 * server gave it.
 *
 * The link from one id to the other lives in the query cache, not in memory:
 * the cache is what the persister writes to IndexedDB, so an edit parked behind
 * a create that went out just before the tab was closed still finds its row on
 * the next start. Sign-out clears it with everything else.
 */
export const PENDING_IDS_KEY = [...OFFLINE_KEY, 'pending-ids'] as const;

type SentIds = Readonly<Record<string, string>>;

/** The id a row carries until its create has answered: made from the create's own key, so the two can be matched. */
export const pendingId = (idempotencyKey: string): string => `pending-${idempotencyKey}`;

export const isPendingId = (id: string): boolean => id.startsWith('pending-');

/**
 * An edit or a delete of a row whose create never reached the server — it was
 * refused, or it is gone. Not a network failure, so the retry policy drops it
 * rather than sending it again: there is nothing on the server to change.
 */
export class UnsentRowError extends Error {
  constructor() {
    super('This row never reached the server');
    this.name = 'UnsentRowError';
  }
}

/** Called once a create has answered: from now on its pending id means this row. */
export function rememberSentId(qc: QueryClient, pending: string, sent: string): void {
  qc.setQueryData<SentIds>(PENDING_IDS_KEY, (ids) => ({ ...ids, [pending]: sent }));
}

/** The id to send a write under. An id the server made passes through; a pending one must have been answered for. */
export function sentIdOf(qc: QueryClient, id: string): string {
  if (!isPendingId(id)) return id;
  const sent = qc.getQueryData<SentIds>(PENDING_IDS_KEY)?.[id];
  if (sent === undefined) throw new UnsentRowError();
  return sent;
}
