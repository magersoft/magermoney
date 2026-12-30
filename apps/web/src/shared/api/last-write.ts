import type { PersistedClient } from '@tanstack/query-persist-client-core';
import { RECEIVED_KEY } from './connection';
import { OFFLINE_KEY } from './pending-ids';

/**
 * When this device last wrote something, or last heard what became of it. Stored on the
 * device: the name must not change. A time, and nothing about the write.
 */
const LAST_WRITE_KEY = 'lastWriteAt';

/**
 * Notes that a write is going out, or that it has been answered or given up.
 *
 * The cache reaches the device a moment after it has changed, and a page left in that
 * moment (a reload, a phone that closes the app) may take the save along unfinished. The
 * next page would then find the lists from before the write, less than a minute old, and
 * show them without asking: a month just closed was «not among the closed ones». This is
 * kept in `localStorage`, which is written before the next line runs.
 */
export function noteWrite(): void {
  try {
    localStorage.setItem(LAST_WRITE_KEY, String(Date.now()));
  } catch {
    // Without it the lists are as old as they say, as before.
  }
}

function lastWriteAt(): number {
  try {
    return Number(localStorage.getItem(LAST_WRITE_KEY)) || 0;
  } catch {
    return 0;
  }
}

/** Kept by the app for itself: there is nowhere to read it again. */
const OWN: ReadonlySet<unknown> = new Set([OFFLINE_KEY[0], RECEIVED_KEY[0]]);

/**
 * What the device kept, with every answer from before the last write marked as one to read
 * again. One of the same moment may be from before it. One from a time that has not come
 * yet was dated by a clock that has been put back since, and tells nothing of its age.
 */
export function staleBeforeLastWrite(stored: PersistedClient): PersistedClient {
  const at = lastWriteAt();
  const now = Date.now();
  const queries = stored.clientState.queries.map((query) => {
    const read = query.state.dataUpdatedAt;
    return (read > at && read <= now) || OWN.has(query.queryKey[0])
      ? query
      : { ...query, state: { ...query.state, isInvalidated: true } };
  });
  return { ...stored, clientState: { ...stored.clientState, queries } };
}
