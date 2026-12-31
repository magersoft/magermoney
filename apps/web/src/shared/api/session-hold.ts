import {
  MutationCache,
  type Mutation,
  type MutationCacheNotifyEvent,
  type NetworkMode,
} from '@tanstack/vue-query';
import { noLongerWaiting } from './device-save';
import { noteWrite } from './last-write';
import { PARKED_OFFLINE } from './offline-write';
import { writeMade, writeOver, writeTaken } from './use-write-wait';
import { inOrder, madeBefore } from './write-order';

type MutationCacheConfig = NonNullable<ConstructorParameters<typeof MutationCache>[0]>;
type AnyMutation = Mutation<unknown, unknown, unknown, unknown>;

/**
 * Whether a write may wait on the device: only one registered for the offline
 * queue, whose code a restored mutation finds under its key (ADR 0012).
 * `PARKED_OFFLINE` is what a registration spreads into its defaults, and its
 * network mode is the one that lets a write pause.
 */
export const mayWait = (mutation: { options: { networkMode?: NetworkMode } }): boolean =>
  mutation.options.networkMode === PARKED_OFFLINE.networkMode;

/** Whether a queue write may go now, as the tabs on the device take turns (ADR 0018). */
export type TurnGate = (mutation: AnyMutation) => boolean;

/**
 * A write waits for a session the way it waits for a connection.
 *
 * A session can end without anyone signing out: the refresh token was revoked
 * on another device, or ran out while the phone sat in a drawer. The writes
 * parked before that are still the person's, and the only copy of them. Sent
 * with no session they would come back 401, or be refused as nobody's, and
 * be gone. So while nobody is signed in no queue write starts or goes on: the
 * retryer pauses it instead, exactly as it does offline, and a paused write is
 * what the persister keeps in IndexedDB. Once someone signs in, the writes that
 * are theirs go out (`replayOfflineMutations`); whose they are is settled
 * before that (`claimCache`).
 *
 * `canRun` is the one question TanStack asks before a mutation starts and
 * before it continues after a retry or a pause — the same hook its scopes
 * (the journal queue) answer through — so holding there covers a write
 * started, retried and resumed alike. `session-lapse.test.ts` pins that.
 *
 * Only the writes in the offline queue are held. Any other write has its code
 * only in the screen that made it: held, it would be paused, stored, and come
 * back after a restart with nothing to send it (ADR 0012). It goes out instead
 * and fails as a 401, the way it fails with no connection, and its screen has
 * gone to sign-in by then (ADR 0015).
 */
export class SessionMutationCache extends MutationCache {
  constructor(config: MutationCacheConfig = {}) {
    super({
      ...config,
      /* The first to hear of an answer: what the write does with it, reading its lists again too, comes after. */
      onSuccess: (...answer) => {
        noteWrite();
        noLongerWaiting(answer[1]);
        writeTaken(answer[3]);
        return config.onSuccess?.(...answer);
      },
      /* Refused or not heard of again: what the server has now is not known here. */
      onError: (...failure) => {
        noteWrite();
        return config.onError?.(...failure);
      },
    });
  }

  #isSignedIn: () => boolean = () => true;
  #turn: TurnGate | undefined;

  /** Wired by the composition root once it knows where the session lives; until then nothing is held. */
  holdWhileSignedOut(isSignedIn: () => boolean): this {
    this.#isSignedIn = isSignedIn;
    return this;
  }

  /**
   * Hands the order of the queue writes to the tabs' turns (`takeTurns`): a
   * queue write goes only when the turn says so. The turn orders each queue
   * by when its writes were made, the writes this tab took from others among
   * them, which the cache would put behind its own (it orders a scope by when
   * a write joined it). Without it the cache orders them, as before.
   */
  inTurns(gate: TurnGate): this {
    this.#turn = gate;
    return this;
  }

  /**
   * A write the cache no longer holds never runs again, so it never settles
   * either. The cache drops a write while it may still be retrying: at sign-out,
   * and when someone else signs in (`claimCache`). Run again, it would fail
   * under the next person and its rollback would put the previous person's
   * snapshot into their cache. Paused, it is simply let go.
   */
  override canRun(mutation: AnyMutation): boolean {
    if (!this.getAll().some((m) => m === mutation)) return false;
    if (!mayWait(mutation)) return super.canRun(mutation);
    if (!this.#isSignedIn()) return false;
    return this.#turn ? this.#turn(mutation) : super.canRun(mutation);
  }

  /**
   * TanStack stamps a write by the clock, and the queues go by that stamp (ADR 0018).
   * One that a clock put back would place before a write already waiting gets the next
   * moment instead. Done before anybody hears of the write, for the stamp is a part of
   * what tells one write from another (`writeId`).
   */
  override notify(event: MutationCacheNotifyEvent): void {
    const { mutation } = event;
    if (mutation && event.type === 'added') writeMade(mutation);
    if (event.type === 'updated' && event.action.type === 'pending') noteWrite();
    if (
      mutation &&
      (event.type === 'removed' ||
        (event.type === 'updated' && ['success', 'error'].includes(event.action.type)))
    ) {
      noLongerWaiting(mutation.state.variables);
      writeOver(mutation);
    }
    if (mutation && mayWait(mutation)) {
      if (event.type === 'added') {
        const { submittedAt, variables } = mutation.state;
        const { edit } = (variables ?? {}) as { edit?: { at?: unknown } };
        madeBefore(submittedAt);
        if (typeof edit?.at === 'number') madeBefore(edit.at);
      }
      if (event.type === 'updated' && event.action.type === 'pending')
        mutation.state.submittedAt = inOrder(mutation.state.submittedAt);
    }
    super.notify(event);
  }
}
