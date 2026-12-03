/**
 * Everything a sign-out has to forget. On a shared device the next person signs
 * in to the same browser, so an answer cached for the previous account — in the
 * query cache, in its IndexedDB mirror, in the service worker's `api` bucket or
 * in a remembered display currency — would be their data on someone else's
 * screen.
 *
 * A session can also end without a sign-out, and then nothing is cleared: the
 * writes parked on the device wait for their owner (ADR 0011). If someone else
 * signs in instead, the query cache is emptied of the previous account by
 * `claimCache`, and what lives outside it — registered with `onAccountChange`,
 * plus the service worker's bucket — goes with `forgetPreviousAccount`.
 *
 * The owners register their own cleanup at import time; this module knows only
 * that they exist. That keeps `shared` free of any module's subject matter and
 * keeps the wiring impossible to forget: importing the cache is registering it.
 */

/** The runtime cache name the service worker keeps API responses under (`vite.config.ts`). */
export const API_CACHE_NAME = 'api';

type Cleanup = () => void | Promise<void>;

/** Only at sign-out: the query cache, which holds the person's parked writes. */
const onSignOut = new Set<Cleanup>();
/** At sign-out, and whenever another account takes the device. */
const onAnotherAccount = new Set<Cleanup>();

/** Registers what a sign-out forgets. Returns a function that unregisters it, for tests. */
export function onClearClientCaches(cleanup: Cleanup): () => void {
  onSignOut.add(cleanup);
  return () => onSignOut.delete(cleanup);
}

/**
 * Registers what no other account may inherit: forgotten at sign-out, and when
 * someone else signs in after a session that lapsed. Returns a function that
 * unregisters it, for tests.
 */
export function onAccountChange(cleanup: Cleanup): () => void {
  onAnotherAccount.add(cleanup);
  return () => onAnotherAccount.delete(cleanup);
}

/**
 * Best effort by design: a storage failure must not leave the person signed in
 * with a half-cleared cache, so each cleanup is awaited and its failure logged
 * rather than thrown.
 */
async function run(cleanups: Iterable<Cleanup>): Promise<void> {
  for (const cleanup of cleanups) {
    try {
      await cleanup();
    } catch (error) {
      console.error('Failed to clear a client cache', error);
    }
  }

  // Absent in tests, in Node, and on an insecure origin.
  if (typeof caches === 'undefined') return;
  try {
    await caches.delete(API_CACHE_NAME);
  } catch (error) {
    console.error('Failed to clear the service worker API cache', error);
  }
}

/** Forgets everything: the person signed out. */
export function clearClientCaches(): Promise<void> {
  return run([...onSignOut, ...onAnotherAccount]);
}

/**
 * Forgets what the previous account left outside the query cache, now that
 * someone else has the device. The query cache itself is `claimCache`'s: it
 * keeps what is plainly the new person's own.
 */
export function forgetPreviousAccount(): Promise<void> {
  return run(onAnotherAccount);
}
