/**
 * Everything a sign-out has to forget. On a shared device the next person signs
 * in to the same browser, so an answer cached for the previous account — in the
 * query cache, in its IndexedDB mirror, in a legacy worker's `api` bucket or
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
import { caught } from '@/shared/errors/caught';

// A previous NetworkFirst worker can recreate this after deletion. Isolation
// never waits for storage and never depends on it succeeding.
export async function dropLegacyApiCache(): Promise<void> {
  try {
    await globalThis.caches?.delete('api');
  } catch {
    // Retry at the next launch or change of account.
  }
}

type Cleanup = () => void | Promise<void>;
/** Told whether the person signed out in this tab, or in another one that clears the device itself. */
type SignOutCleanup = (here: boolean) => void | Promise<void>;

/** Only at sign-out: the query cache, which holds the person's parked writes. */
const onSignOut = new Set<SignOutCleanup>();
/** At sign-out, and whenever another account takes the device. */
const onAnotherAccount = new Set<Cleanup>();

/** Registers what a sign-out forgets. Returns a function that unregisters it, for tests. */
export function onClearClientCaches(cleanup: SignOutCleanup): () => void {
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
async function run(cleanups: Iterable<SignOutCleanup>, here = false): Promise<void> {
  for (const cleanup of cleanups) {
    try {
      /* One that is done at once does not put the rest off: the next screen is on its way already. */
      const pending = cleanup(here);
      if (pending) await pending;
    } catch (error) {
      caught(error, 'Failed to clear a client cache');
      console.error('Failed to clear a client cache', error);
    }
  }

  void dropLegacyApiCache();
}

/** Forgets everything: the person signed out. */
export function clearClientCaches(here = true): Promise<void> {
  return run([...onSignOut, ...onAnotherAccount], here);
}

/**
 * Forgets what the previous account left outside the query cache, now that
 * someone else has the device. The query cache itself is `claimCache`'s: it
 * keeps what is plainly the new person's own.
 */
export function forgetPreviousAccount(): Promise<void> {
  return run(onAnotherAccount);
}
