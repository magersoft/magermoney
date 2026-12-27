import type { PersistedClient, Persister, Promisable } from '@tanstack/query-persist-client-core';
import { answerVersions } from './answer-cache';
import { OFFLINE_KEY } from './pending-ids';

/** A save that fails is the wrapped persister's to report; the one after it still goes. */
const ignore = () => undefined;

export interface PromptPersister extends Persister {
  /** Writes the latest cache now, if a save is still waiting. */
  flush(): Promise<void>;
}

/**
 * What a save holds that nothing can fetch again: the writes parked on the
 * device and what the offline queue keeps for itself under `OFFLINE_KEY` (the
 * unsaved list, the pending ids, the owner). Compared as JSON; never logged,
 * the variables hold amounts.
 */
const irreplaceable = ({ clientState }: PersistedClient): string =>
  JSON.stringify([
    clientState.mutations,
    clientState.queries
      .filter(({ queryKey }) => queryKey[0] === OFFLINE_KEY[0])
      .map(({ queryKey, state }) => [queryKey, state.data]),
  ]);

// Group the first answers arriving together on Home. The deadline runs
// from the first new key, so another response cannot keep postponing it.
const FIRST_BATCH_MS = 50;

/**
 * Queue changes go out immediately. Give new reads a short batch of their
 * own so a full navigation can restore the screen that just opened. Repeat
 * reads share the usual one-second interval. Every save takes the latest
 * snapshot and waits for earlier writes to finish.
 */
export function savePromptly(persister: Persister, interval: number): PromptPersister {
  /** The newest save not yet handed over. */
  let waiting: PersistedClient | undefined;
  /** What the newest save held that cannot be fetched again. */
  let held = '';
  let lastWrite = Number.NEGATIVE_INFINITY;
  let answers: ReturnType<typeof answerVersions> = new Map();
  let due = Infinity;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let writing: Promise<void> = Promise.resolve();

  /** Runs after every save and removal already asked for; one that fails does not stop the ones after it. */
  const queue = (step: () => Promisable<void>): Promise<void> => {
    const done = writing.then(step);
    writing = done.catch(() => undefined);
    return done;
  };
  const cancel = () => {
    clearTimeout(timer);
    due = Infinity;
  };
  const flush = (): Promise<void> => {
    cancel();
    if (waiting) {
      lastWrite = Date.now();
      answers = answerVersions(waiting);
    }
    return queue(() => {
      const client = waiting;
      waiting = undefined;
      return client && persister.persistClient(client);
    });
  };

  return {
    persistClient(client) {
      waiting = client;
      const now = irreplaceable(client);
      // A write can change the list just before a full navigation. If only
      // the old fresh copy reaches the next page, it won't even refetch.
      const invalidated = client.clientState.queries.some(({ queryHash, state }) => {
        if (!state.isInvalidated) return false;
        const previous = answers.get(queryHash);
        return !previous?.isInvalidated || previous.dataUpdateCount !== state.dataUpdateCount;
      });
      // A backward clock adjustment must not extend a one-second timer.
      const elapsed = Date.now() - lastWrite;
      if (invalidated || now !== held || elapsed < 0 || elapsed >= interval) {
        held = now;
        return flush();
      }
      const first = client.clientState.queries.some(
        (q) => q.queryKey[0] !== OFFLINE_KEY[0] && !answers.has(q.queryHash),
      );
      const deadline = Math.min(
        lastWrite + interval,
        first ? Date.now() + FIRST_BATCH_MS : Infinity,
      );
      if (deadline >= due) return;
      cancel();
      due = deadline;
      timer = setTimeout(() => void flush().catch(ignore), due - Date.now());
    },
    restoreClient: () => persister.restoreClient(),
    removeClient() {
      cancel();
      waiting = undefined;
      answers.clear();
      return queue(() => persister.removeClient());
    },
    flush,
  };
}

/**
 * Writes what is still waiting when the page goes to the background or away.
 * On a phone that is the last moment the page is sure to run: after it, the
 * system may close it without another event. Coming back to the foreground
 * writes early what would have gone within the second anyway.
 */
export function flushWhenLeaving(persister: PromptPersister, page: Window = window): () => void {
  const leave = () => void persister.flush().catch(ignore);
  page.addEventListener('pagehide', leave);
  page.document.addEventListener('visibilitychange', leave);
  return () => {
    page.removeEventListener('pagehide', leave);
    page.document.removeEventListener('visibilitychange', leave);
  };
}
