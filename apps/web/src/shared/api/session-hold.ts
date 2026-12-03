import { MutationCache, type Mutation } from '@tanstack/vue-query';

/**
 * A write waits for a session the way it waits for a connection.
 *
 * A session can end without anyone signing out: the refresh token was revoked
 * on another device, or ran out while the phone sat in a drawer. The writes
 * parked before that are still the person's, and the only copy of them. Sent
 * with no session they would come back 401, or be refused as nobody's, and
 * be gone. So while nobody is signed in no write starts or goes on: the
 * retryer pauses it instead, exactly as it does offline, and a paused write is
 * what the persister keeps in IndexedDB. Once someone signs in, the writes that
 * are theirs go out (`replayOfflineMutations`); whose they are is settled
 * before that (`claimCache`).
 *
 * `canRun` is the one question TanStack asks before a mutation starts and
 * before it continues after a retry or a pause — the same hook its scopes
 * (the journal queue) answer through — so holding there covers a write
 * started, retried and resumed alike. `session-lapse.test.ts` pins that.
 */
export class SessionMutationCache extends MutationCache {
  #isSignedIn: () => boolean = () => true;

  /** Wired by the composition root once it knows where the session lives; until then nothing is held. */
  holdWhileSignedOut(isSignedIn: () => boolean): this {
    this.#isSignedIn = isSignedIn;
    return this;
  }

  /**
   * A write the cache no longer holds never runs again, so it never settles
   * either. The cache drops a write while it may still be retrying: at sign-out,
   * and when someone else signs in (`claimCache`). Run again, it would fail
   * under the next person and its rollback would put the previous person's
   * snapshot into their cache. Paused, it is simply let go.
   */
  override canRun(mutation: Mutation<unknown, unknown, unknown, unknown>): boolean {
    return (
      this.#isSignedIn() && this.getAll().some((m) => m === mutation) && super.canRun(mutation)
    );
  }
}
