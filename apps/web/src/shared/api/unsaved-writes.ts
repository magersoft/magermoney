import { ref } from 'vue';
import {
  onlineManager,
  type Mutation,
  type MutationKey,
  type QueryClient,
} from '@tanstack/vue-query';
import { ApiError, isNetworkFailure } from './client';
import { settledOrParked, UnreplayableWriteError, type WriteOutcome } from './offline-write';
import { OFFLINE_KEY, UnsentRowError } from './pending-ids';

/**
 * Where the writes that never got saved are kept. Under `OFFLINE_KEY`, like the
 * pending ids: the persister writes it to IndexedDB with the parked writes, it
 * crosses an app update with them (`across-releases.ts`), and sign-out clears it
 * with everything else. Stored on the device: it must never change.
 */
export const UNSAVED_KEY = [...OFFLINE_KEY, 'unsaved'] as const;

/**
 * A write the person made that never reached the journal, and that nobody was
 * there to see fail: it was parked with no connection, and when it finally went
 * out the server refused it — or the release that sent it no longer knew how.
 * Kept as it was made, so it can be sent again or put right.
 */
export interface UnsavedWrite {
  /** This device's id for it; the list and its actions name it by this. */
  id: string;
  mutationKey: MutationKey;
  /** What the write would have sent, exactly as it was made. Holds amounts: never logged. */
  variables: unknown;
  /** The HTTP status the server answered with, or `null` when no answer came. */
  status: number | null;
  /** Why: the API's own code, or the client's for a failure that is not an answer. */
  code: string;
  /** When the person made it (`Date.now()` at the time). */
  madeAt: number;
  /** When it was refused. */
  refusedAt: number;
}

/** Any write, as the mutation cache lists them. */
type AnyMutation = Mutation<unknown, Error, unknown, unknown>;

/**
 * The writes whose outcome nobody is waiting for. Mutations are objects of one
 * client each, so one set serves every client; a mutation the cache has dropped
 * drops out of it by itself.
 */
const unattended = new WeakSet<AnyMutation>();
/** A write sent again from the list: which entry it is, and when the person first made it. */
const retried = new WeakMap<AnyMutation, Pick<UnsavedWrite, 'id' | 'madeAt'>>();

/** Kept where it was when it is already listed (a write sent again and refused again), added at the end otherwise. */
const keep = (qc: QueryClient, write: UnsavedWrite): void => {
  qc.setQueryData<UnsavedWrite[]>(UNSAVED_KEY, (list = []) =>
    list.some((w) => w.id === write.id)
      ? list.map((w) => (w.id === write.id ? write : w))
      : [...list, write],
  );
};

const forget = (qc: QueryClient, id: string): void => {
  qc.setQueryData<UnsavedWrite[]>(UNSAVED_KEY, (list = []) => list.filter((w) => w.id !== id));
};

/**
 * Why a write failed, as a status and a code; no message — the one a person
 * reads is the screen's to word. A failure that is not the server's answer gets
 * the client's own code.
 */
function reasonOf(error: unknown): { status: number | null; code: string } {
  if (error instanceof ApiError) return { status: error.status, code: error.code };
  if (error instanceof UnreplayableWriteError) return { status: null, code: 'unreplayable' };
  if (error instanceof UnsentRowError) return { status: null, code: 'unsent_row' };
  if (isNetworkFailure(error)) return { status: null, code: 'network' };
  return { status: null, code: 'unknown' };
}

/**
 * Whose a write is, as the write itself records it; `undefined` when it does
 * not say. The list is read by the same test: it crosses restarts in IndexedDB,
 * and only the person who made a write may see it.
 */
export function ownerOf(variables: unknown): unknown {
  return typeof variables === 'object' && variables !== null && 'ownerId' in variables
    ? variables.ownerId
    : undefined;
}

/**
 * Starts keeping the writes nobody is waiting for when they fail. A form waits
 * for its own write and says itself what went wrong. Nobody waits for:
 *
 * - a write parked with no connection: its sheet closed and said the write was
 *   kept on the device. Paused with no connection is parked, exactly as
 *   `settledOrParked` decides it — including a write that was waiting in the
 *   queue when the connection dropped;
 * - a write restored from IndexedDB: nobody on this start made it.
 *
 * Call it before the persisted cache is restored, or the restored writes go by
 * unseen.
 *
 * Only the signed-in person's own writes are kept. Anyone else's — refused as
 * `ForeignWriteError`, or refused before anything checked whose it was (a write
 * this release has no code for, a request that was on its way when its account
 * signed out) — carries someone else's amounts and names, and the person signed
 * in now can neither send it nor see it. Every failure is logged by its key and
 * code alone: the variables carry amounts.
 */
export function watchUnsavedWrites(qc: QueryClient, signedIn: () => string | null): () => void {
  const markParked = () => {
    if (onlineManager.isOnline()) return;
    for (const m of qc.getMutationCache().getAll()) if (m.state.isPaused) unattended.add(m);
  };
  const stopOnline = onlineManager.subscribe(markParked);
  const stopCache = qc.getMutationCache().subscribe((event) => {
    if (event.type === 'added' && event.mutation.state.isPaused) unattended.add(event.mutation);
    if (event.type !== 'updated') return;
    const { mutation, action } = event;
    if (mutation.state.isPaused && !onlineManager.isOnline()) unattended.add(mutation);
    if (action.type !== 'error' || !unattended.has(mutation)) return;
    const mutationKey = mutation.options.mutationKey ?? [];
    if (ownerOf(mutation.state.variables) !== signedIn()) {
      console.warn('A write made offline was not saved', mutationKey, 'foreign');
      return;
    }
    const reason = reasonOf(action.error);
    console.warn('A write made offline was not saved', mutationKey, reason.code);
    keep(qc, {
      id: crypto.randomUUID(),
      madeAt: mutation.state.submittedAt,
      ...retried.get(mutation),
      mutationKey,
      variables: mutation.state.variables,
      ...reason,
      refusedAt: Date.now(),
    });
  });
  return () => {
    stopCache();
    stopOnline();
  };
}

/** The writes that never got saved, oldest first. */
export function unsavedWrites(qc: QueryClient): UnsavedWrite[] {
  return qc.getQueryData<UnsavedWrite[]>(UNSAVED_KEY) ?? [];
}

/**
 * Sends an unsaved write again, exactly as it was made: the same variables, so
 * the same Idempotency-Key. A refused create gave its key back (ADR 0007), and
 * if the refusal was only a lost answer the server returns the first one instead
 * of writing twice; a correction queued behind a create still names its row by
 * that key's pending id. It goes through the registered defaults, so through the
 * same queue, with the same optimistic patch.
 *
 * Nobody waits for it but the list. It leaves the list once it is saved, or
 * parked again with no connection — then it is an ordinary parked write — and
 * a refusal puts it back where it was, with the new reason. Resolves like a
 * form's write: `'sent'` or `'parked'`; rejects when it is refused again.
 */
export function retryUnsaved(qc: QueryClient, id: string): Promise<WriteOutcome> {
  const write = unsavedWrites(qc).find((w) => w.id === id);
  if (!write) return Promise.resolve('sent');
  const mutation = qc
    .getMutationCache()
    .build<unknown, Error, unknown, unknown>(qc, { mutationKey: write.mutationKey });
  unattended.add(mutation);
  retried.set(mutation, { id: write.id, madeAt: write.madeAt });
  const isPaused = ref(false);
  const stop = qc.getMutationCache().subscribe((event) => {
    if (event.type === 'updated' && event.mutation === mutation)
      isPaused.value = mutation.state.isPaused;
  });
  return settledOrParked(mutation.execute(write.variables), isPaused)
    .then((outcome) => {
      forget(qc, id);
      return outcome;
    })
    .finally(stop);
}

/** The person decided an unsaved write is not needed: it is forgotten, and nothing is sent. */
export function dismissUnsaved(qc: QueryClient, id: string): void {
  forget(qc, id);
}
