import {
  computed,
  getCurrentScope,
  onScopeDispose,
  ref,
  shallowRef,
  watch,
  type ComputedRef,
  type Ref,
} from 'vue';
import {
  onlineManager,
  type MutationFunctionContext,
  type MutationKey,
  type QueryClient,
} from '@tanstack/vue-query';
import { caught } from '../errors/caught';
import { ApiError, isNetworkFailure, isSessionLost } from './client';
import { confirmOnDevice } from './device-save';
import { isSilentWrite } from './write-time';

/** One offline failure pauses; the few retries after that are for a flaky connection, not for a busy server. */
const MUTATION_RETRIES = 3;

/**
 * A write in the offline queue is sent again only when the API never looked at
 * it: the request never reached it, or it was turned away for want of a
 * session (401), and the write waits for one (ADR 0011). An answer the server
 * gave about the write itself — 400, 409, 500 — is final and is never sent
 * twice: a second `recordBalance` would be a second entry in the journal.
 */
export function retryLostRequest(failureCount: number, error: unknown): boolean {
  return (isNetworkFailure(error) || isSessionLost(error)) && failureCount < MUTATION_RETRIES;
}

/**
 * Any other write is sent again only for a request that never arrived, and only
 * while there is a connection to send it on. With none, or with no session, it
 * fails there and then rather than waiting: waiting is a pause, a paused write
 * is stored, and after a restart it has nothing to send it (ADR 0012, and see
 * `PARKED_OFFLINE`). One the server was silent about is not sent again by itself
 * either: its form has waited long enough, and the next press is the person's.
 */
export function retryWhileOnline(failureCount: number, error: unknown): boolean {
  return (
    isNetworkFailure(error) &&
    !isSilentWrite(error) &&
    failureCount < MUTATION_RETRIES &&
    onlineManager.isOnline()
  );
}

/**
 * What a write registered for the offline queue adds to its defaults. With no
 * connection it is paused instead of failing, so it is stored in IndexedDB with
 * the cache and goes out by itself once the network is back — after a restart
 * too, because a restored mutation finds its code under its key.
 *
 * Every other write — one that has its code only in the screen that made it —
 * is refused offline by the client's defaults, so its form can say nothing was
 * saved (TASK-076). Paused, it would have been stored, restored after a restart
 * with nothing to send it, and lost without a word. A write joins the queue
 * only together with a registration, a sample in `parked-writes.json`, and the
 * `ownerId` the list of unsaved writes keeps it by.
 */
export const PARKED_OFFLINE = {
  networkMode: 'offlineFirst',
  retry: retryLostRequest,
} as const;

/**
 * What became of a write: it reached the API, or it is parked on the device
 * until there is a connection again.
 */
export type WriteOutcome = 'sent' | 'parked';

/**
 * The refusals the list of unsaved writes has taken (ADR 0010). A write in the
 * list is told there and nowhere else. The form that made it closed long ago,
 * so a promise of the form's that still waits for the write is not told
 * either: it would show the refusal a second time, in a toast over whatever
 * screen is open now.
 */
const listed = new WeakSet<object>();

/** The list of unsaved writes tells this refusal; whoever else still waits for the write is not told. */
export function markListed(error: unknown): void {
  if (typeof error === 'object' && error !== null) listed.add(error);
}

const isListed = (error: unknown): boolean =>
  typeof error === 'object' && error !== null && listed.has(error);

/** What is seen of a write from outside: TanStack's own refs, or `followWrite` for one with no screen. */
export interface WriteState {
  variables?: Readonly<Ref<unknown>>;
  isPaused: Readonly<Ref<boolean>>;
  /** What became of its last try. */
  failureReason: Readonly<Ref<unknown>>;
}

/**
 * There is a connection, and the queue stands still all the same: the server is
 * silent about the write at its head, or another tab's. The ones behind it are not
 * going anywhere, so they are kept on the device as with no connection.
 * `watchUnsavedWrites` keeps it.
 */
export const queueStuck = shallowRef(false);

/** Calls whenever what was kept on the device is on its way again. Returns what stops it. */
export function onQueueMoving(call: () => void): () => void {
  const look = () => {
    if (onlineManager.isOnline() && !queueStuck.value) call();
  };
  const stopOnline = onlineManager.subscribe(look);
  const stopStuck = watch(queueStuck, look, { flush: 'sync' });
  return () => {
    stopOnline();
    stopStuck();
  };
}

/** Kept on the device, and nobody waits for it. */
const isParked = (write: WriteState, online: boolean): boolean =>
  (write.isPaused.value && (!online || queueStuck.value)) ||
  isSilentWrite(write.failureReason.value);

/** For a write sent with no screen behind it; `update` when the cache says that it has moved. */
export function followWrite(mutation: {
  state: { isPaused: boolean; failureReason: unknown; variables?: unknown };
}): WriteState & { update(): void } {
  const variables = shallowRef<unknown>();
  const isPaused = ref(false);
  const failureReason = shallowRef<unknown>();
  return {
    variables,
    isPaused,
    failureReason,
    update() {
      variables.value = mutation.state.variables;
      isPaused.value = mutation.state.isPaused;
      failureReason.value = mutation.state.failureReason;
    },
  };
}

/**
 * A mutation paused with no network never settles — its promise waits for the
 * connection, which can be hours. A form awaiting that promise would stay open
 * with its button spinning, so a parked write resolves here instead: the screen
 * closes and says the write is kept. A real failure still rejects.
 *
 * Except one the list of unsaved writes has taken (`markListed`): then the
 * promise never settles. Nobody was waiting for that write any more. It was
 * parked, or held while nobody was signed in, and the screen it came from is
 * gone. A rejection would show the refusal again in a toast. Resolving would
 * be worse: it runs what the form does after a save, such as going back to
 * the account, on whatever screen the person has reached since.
 *
 * Paused is not the same as parked. A write queued behind another one in its
 * scope is paused too, with the connection up, and goes out the moment the one
 * ahead answers; the form waits for it. Only a paused write with no connection
 * to send it on is parked — including one that was waiting in the queue when
 * the connection dropped, which is why the network is watched as well.
 *
 * A server that stays silent is no connection either (`write-time.ts`): the write
 * is kept on the device and sent again under its key, and nobody waits for it, nor
 * for the ones behind it (`queueStuck`).
 */
export function answeredOrParked<T>(settled: Promise<T>, write: WriteState): Promise<T | 'parked'> {
  return new Promise<T | 'parked'>((resolve, reject) => {
    const online = ref(onlineManager.isOnline());
    const unsubscribe = onlineManager.subscribe((isOnline) => {
      online.value = isOnline;
    });
    const parked = computed(() => isParked(write, online.value));
    let stopWaiting: (() => void) | undefined;
    const park = () => {
      finish();
      stopWaiting = confirmOnDevice(write.variables?.value, () => resolve('parked'));
    };
    // Not `immediate`: a callback run during `watch` itself could not stop it yet.
    const stop = watch(parked, (now) => {
      if (now) park();
    });
    function finish() {
      stopWaiting?.();
      stop();
      unsubscribe();
    }
    if (parked.value) park();
    settled.then(
      (answer) => {
        finish();
        resolve(answer);
      },
      (error: unknown) => {
        finish();
        if (isListed(error)) return;
        // After a park this is a no-op, and it is also what keeps the eventual
        // rejection of a resumed mutation from going unhandled.
        reject(error instanceof Error ? error : new Error(String(error)));
      },
    );
  });
}

/** The same, for whoever has no use for the answer itself. */
export const settledOrParked = (
  settled: Promise<unknown>,
  write: WriteState,
): Promise<WriteOutcome> =>
  answeredOrParked(
    settled.then(() => 'sent' as const),
    write,
  );

/**
 * Sends a write that is registered for the offline queue with no screen behind
 * it: an «Undo» is pressed when the sheet that made the record is gone, and what
 * a composable of that sheet knew of its mutation stopped with it. It is the
 * same write as the screen's own: in the same queue, with the same patch.
 */
export function sendRegistered(
  qc: QueryClient,
  mutationKey: MutationKey,
  variables: unknown,
): Promise<WriteOutcome> {
  const cache = qc.getMutationCache();
  const mutation = cache.build<unknown, Error, unknown, unknown>(qc, { mutationKey });
  const write = followWrite(mutation);
  const stop = cache.subscribe((event) => {
    if (event.type === 'updated' && event.mutation === mutation) write.update();
  });
  return settledOrParked(mutation.execute(variables), write).finally(stop);
}

/** The connection as TanStack sees it, as a ref that follows it for as long as the caller's scope lives. */
function useOnline(): Ref<boolean> {
  const online = ref(onlineManager.isOnline());
  const unsubscribe = onlineManager.subscribe((isOnline) => {
    online.value = isOnline;
  });
  if (getCurrentScope()) onScopeDispose(unsubscribe);
  return online;
}

/**
 * Whether the person should wait for a write — what a form's busy button
 * shows. A parked write is not waited on: the sheet has closed and said so. A
 * write queued behind another one with the connection up is: it goes out in a
 * moment, and a second tap meanwhile would send it twice. Unless the queue stands
 * still (`queueStuck`). Call it in `setup`.
 */
export function pendingUnlessParked(
  m: WriteState & { isPending: Ref<boolean> },
): ComputedRef<boolean> {
  const online = useOnline();
  return computed(() => m.isPending.value && !isParked(m, online.value));
}

/**
 * A write that was made by another account. Not a network failure, so the retry
 * policy drops it instead of sending it: it is never retried, and never sent.
 */
export class ForeignWriteError extends Error {
  constructor() {
    super('This write was made by another account');
    this.name = 'ForeignWriteError';
  }
}

/**
 * A write parked by an earlier release that this release has no code for: its
 * key is no longer registered, so there is nothing that knows what to send.
 * Not a network failure, so the retry policy drops it rather than sending it,
 * and the queue behind it goes on. It fails as a write the server refused does.
 */
export class UnreplayableWriteError extends Error {
  constructor() {
    super('This release cannot send a write parked by an earlier one');
    this.name = 'UnreplayableWriteError';
  }
}

/**
 * A write worked out from an earlier one in its queue that was refused: it
 * carries what the server would not take, so it is not sent either. Not a
 * network failure, so it is never retried.
 */
export class BuiltOnRefusedError extends Error {
  constructor() {
    super('This write was built on one that was refused');
    this.name = 'BuiltOnRefusedError';
  }
}

/**
 * What a mutation does when nothing registered says what it does: the client's
 * default, which every registration and every screen's own `mutationFn`
 * overrides. Only a write restored from IndexedDB ever reaches it. Logged by its
 * key alone — the variables carry amounts.
 */
export function refuseUnknownWrite(
  _variables: unknown,
  { mutationKey }: MutationFunctionContext,
): Promise<never> {
  console.error('A write parked offline has no code to send it in this release', mutationKey);
  const error = new UnreplayableWriteError();
  caught(error, 'A write parked offline has no code to send it in this release');
  return Promise.reject(error);
}

/**
 * A parked write outlives the session that made it — the tab can be closed,
 * signed out and signed in as somebody else before it ever goes out. The write
 * carries the id of the account that made it, and is dropped when the tab
 * knows someone else is signed in (or nobody). What the tab knows can lag
 * behind the device, so the token itself is checked against the owner where
 * it is sent (`sendAs`, ADR 0014).
 */
export function assertOwner(ownerId: string | null, signedIn: string | null): void {
  if (ownerId !== signedIn) throw new ForeignWriteError();
}

/**
 * A DELETE answered 404 found nothing to delete — and nothing needs deleting.
 * That is the answer a repeat gets when the first attempt went through and only
 * its answer was lost, and the answer to a row deleted from another device
 * meanwhile: either way the row is gone, which is what the person asked for.
 * Deletes carry no Idempotency-Key (ADR 0008), so this is how a repeat stays
 * harmless. Any other refusal is still a failure.
 */
export async function goneIsDone(send: () => Promise<void>): Promise<void> {
  try {
    await send();
  } catch (error) {
    if (error instanceof ApiError && error.status === 404) return;
    throw error;
  }
}
