import { watch } from 'vue';
import {
  onlineManager,
  type Mutation,
  type MutationKey,
  type NetworkMode,
  type QueryClient,
} from '@tanstack/vue-query';
import { MOVED_BY_SHOWN, type MovedBalance } from '@magermoney/contracts';
import { ApiError, isNetworkFailure } from './client';
import { deletionOver, editOver, RecordChangedError, type Conflict, type EditStamp } from './edits';
import { KEY_LIFETIME, settleKey } from './idempotency';
import { tellLate } from './late-answers';
import {
  followWrite,
  markListed,
  queueStuck,
  settledOrParked,
  UnreplayableWriteError,
  type WriteOutcome,
} from './offline-write';
import { OFFLINE_KEY, UnsentRowError } from './pending-ids';
import { mayWait } from './session-hold';
import { afterWaiting, isSilentWrite, LET_GO_AFTER } from './write-time';
import type { WrittenVars } from './written';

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
  /** A retry refused again has a new version of the same card (ADR 0021). */
  revision?: string;
  mutationKey: MutationKey;
  /** What the write would have sent, exactly as it was made. Holds amounts: never logged. */
  variables: unknown;
  /** The HTTP status the server answered with, or `null` when no answer came. */
  status: number | null;
  /** Why: the API's own code, or the client's for a failure that is not an answer. */
  code: string;
  /**
   * With `record_changed`: the record as the server had it, and what the edit comes
   * to over it (ADR 0031).
   */
  changed?: { now: object | null } & Conflict;
  /**
   * With `balance_moved` and `balance_written_since`: the balances as they were then, to
   * choose from (ADR 0008).
   */
  moved?: readonly MovedBalance[];
  /** When the person made it (`Date.now()` at the time). */
  madeAt: number;
  /** When it was refused. */
  refusedAt: number;
}

/** What a form is told of the write it puts right: which one it is, and the key it goes on under. */
export interface RefusedWrite {
  id: string;
  /** None on a write parked by a release that had no keys yet. */
  key: string | undefined;
}

/** Any write, as the mutation cache lists them. */
type AnyMutation = Pick<Mutation<unknown, unknown, unknown, unknown>, 'state' | 'meta'> & {
  options: { mutationKey?: MutationKey; networkMode?: NetworkMode };
};

/**
 * The writes whose outcome nobody is waiting for. Mutations are objects of one
 * client each, so one set serves every client; a mutation the cache has dropped
 * drops out of it by itself.
 */
const unattended = new WeakSet<AnyMutation>();

/**
 * Whether a form still waits for this write: it is not one parked, restored or
 * held while nobody was signed in (`watchUnsavedWrites`). Another tab may send
 * a write nobody waits for; one a form waits for stays with its tab (ADR 0018).
 */
export const isWaitedFor = (m: AnyMutation): boolean => !unattended.has(m);
/** TanStack still calls a write pending while its screen refetches (ADR 0021). */
const answered = new WeakSet<AnyMutation>();
export const hasAnswer = (m: AnyMutation): boolean => answered.has(m);

/** A persisted client must commit its answer before the screen starts reading. */
const savers = new WeakMap<QueryClient, () => Promise<void>>();
export function saveBeforeRefetch(qc: QueryClient, save: () => Promise<void>): void {
  savers.set(qc, save);
}

/** Mutation metadata survives both a restart and a handover, unlike a form's promise. */
export function retryOf(
  meta?: Record<string, unknown>,
): Pick<UnsavedWrite, 'id' | 'madeAt'> | undefined {
  const value = meta?.retryOf;
  if (typeof value !== 'object' || !value || !('id' in value) || !('madeAt' in value)) return;
  if (typeof value.id === 'string' && typeof value.madeAt === 'number')
    return { id: value.id, madeAt: value.madeAt };
}

/** The original id doubles as the first revision, including on older devices. */
const refusalIdentity = (mutation: AnyMutation) => {
  const retry = retryOf(mutation.meta);
  return retry
    ? { ...retry, revision: crypto.randomUUID() }
    : { id: crypto.randomUUID(), madeAt: mutation.state.submittedAt };
};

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
function reasonOf(error: unknown): Pick<UnsavedWrite, 'status' | 'code' | 'changed' | 'moved'> {
  if (error instanceof RecordChangedError) {
    const { status, code, now, mine, rest, fields, again } = error;
    return { status, code, changed: { now, mine, rest, fields, again } };
  }
  if (error instanceof ApiError) {
    const { status, code, moved } = error;
    return { status, code, ...(moved?.length ? { moved } : {}) };
  }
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
 * How many of the person's writes exist only on this device: still on their
 * way — parked for a connection or a session, queued, retrying — or refused
 * and kept in the unsaved list. Signing out clears the device, and these go
 * with it, so the person is asked first. Someone else's are not counted: they
 * were never this person's to lose. A write that names no owner (the screens
 * whose writes are not replayed after a restart) is counted: once the cache is
 * claimed (`claimCache`), only the person signed in here can have made it.
 */
export function countUnsentWrites(qc: QueryClient, ownerId: string): number {
  const isMine = (variables: unknown) => {
    const owner = ownerOf(variables);
    return owner === ownerId || owner === undefined;
  };
  const sending = qc
    .getMutationCache()
    .getAll()
    .filter((m) => m.state.status === 'pending' && isMine(m.state.variables));
  const refused = (qc.getQueryData<UnsavedWrite[]>(UNSAVED_KEY) ?? []).filter(
    (w) => ownerOf(w.variables) === ownerId,
  );
  return sending.length + refused.length;
}

/** Whether a write may be kept on this device now: it is the signed-in person's, or, with nobody signed in, it names its owner. */
const isTheirs = (variables: unknown, me: string | null): boolean => {
  const owner = ownerOf(variables);
  return me === null ? typeof owner === 'string' : owner === me;
};

/**
 * Starts keeping the writes nobody is waiting for when they fail. A form waits
 * for its own write and says itself what went wrong. Nobody waits for:
 *
 * - a write parked with no connection: its sheet closed and said the write was
 *   kept on the device. Paused with no connection is parked, exactly as
 *   `settledOrParked` decides it — including a write that was waiting in the
 *   queue when the connection dropped;
 * - a write of the queue the server was silent about for too long
 *   (`write-time.ts`): its sheet closed the same way;
 * - a write behind such a one (`queueStuck`), at once: the one ahead is tried four
 *   times, and would hold this one for as many silences. Or one that has stood in
 *   the queue for as long as a write is waited for: another tab may have the turn;
 * - a write restored from IndexedDB: nobody on this start made it;
 * - a write held while nobody was signed in (`SessionMutationCache`): the
 *   sheet that made it is gone by the time someone signs in and sends it —
 *   including a write that was waiting in the queue when the session ended.
 *
 * Such a refusal is told by the list alone: a form's promise that still waits
 * for the write is not told (`markListed`).
 *
 * Call it before the persisted cache is restored, or the restored writes go by
 * unseen.
 *
 * Only the signed-in person's own writes are kept. Anyone else's — refused as
 * `ForeignWriteError`, or refused before anything checked whose it was (a write
 * this release has no code for) — carries someone else's amounts and names, and
 * the person signed in now can neither send it nor see it. With nobody signed
 * in — the session lapsed while the write was on its way — it is still its
 * owner's, and is kept for them: whoever signs in next claims the cache
 * (`claimCache`), and it goes unless that is the owner. A write the cache no
 * longer holds is not brought back: the person signed out, and everything went.
 * Every failure is logged by its key and code alone: the variables carry amounts.
 */
export function watchUnsavedWrites(qc: QueryClient, signedIn: () => string | null): () => void {
  const isUnattended = (m: AnyMutation) =>
    (m.state.isPaused &&
      (!onlineManager.isOnline() || signedIn() === null || (queueStuck.value && mayWait(m)))) ||
    (mayWait(m) && isSilentWrite(m.state.failureReason));
  const markParked = () => {
    for (const m of qc.getMutationCache().getAll()) if (isUnattended(m)) unattended.add(m);
  };
  /** Those that have stood in the queue for too long, and what counts the time of the others. */
  const overdue = new WeakSet<AnyMutation>();
  const standing = new Map<AnyMutation, () => void>();
  /** Marked in the same step: a form lets go only of what the list has taken. */
  const lookAtQueue = () => {
    queueStuck.value = qc
      .getMutationCache()
      .getAll()
      .some(
        (m) =>
          mayWait(m) &&
          m.state.status === 'pending' &&
          (isSilentWrite(m.state.failureReason) || (m.state.isPaused && overdue.has(m))),
      );
    if (queueStuck.value) markParked();
  };
  const stand = (m: AnyMutation) => {
    if (!mayWait(m) || standing.has(m)) return;
    standing.set(
      m,
      afterWaiting(LET_GO_AFTER, () => {
        if (!m.state.isPaused || !onlineManager.isOnline()) return;
        overdue.add(m);
        lookAtQueue();
        void savers.get(qc)?.();
      }),
    );
  };
  const stopStanding = (m: AnyMutation) => {
    standing.get(m)?.();
    standing.delete(m);
  };
  const stopOnline = onlineManager.subscribe(markParked);
  // A write waiting in the queue gets no event of its own when the session ends.
  const stopSession = watch(signedIn, markParked, { flush: 'sync' });
  const stopCache = qc.getMutationCache().subscribe((event) => {
    const { mutation } = event;
    if (!mutation) return;
    if (event.type === 'added' && mutation.state.isPaused) unattended.add(mutation);
    if (event.type === 'updated') {
      if (event.action.type === 'pending') stand(mutation);
      if (isUnattended(mutation)) unattended.add(mutation);
    }
    if (event.type === 'removed' || mutation.state.status !== 'pending') stopStanding(mutation);
    if (event.type === 'removed' || event.type === 'updated') lookAtQueue();
  });

  // The cache callback runs after the optimistic rollback or pending-id
  // mapping, but before the mutation's onSettled awaits its screen's GET.
  const cache = qc.getMutationCache();
  const previous = cache.config.onSettled;
  const commit = async (mutation: AnyMutation, error: unknown, answer: unknown) => {
    if (!unattended.has(mutation) || answered.has(mutation)) return;
    const retry = retryOf(mutation.meta);
    const mutationKey = mutation.options.mutationKey ?? [];
    if (!cache.getAll().some((m) => m === mutation)) {
      if (error !== null)
        console.warn('A write made offline was not saved', mutationKey, 'signed out');
      return;
    }
    if (!isTheirs(mutation.state.variables, signedIn())) {
      if (error !== null)
        console.warn('A write made offline was not saved', mutationKey, 'foreign');
      return;
    }
    // Mark first: the very save triggered by keep/forget must also remove
    // the mutation. No snapshot may show a refusal without its card.
    answered.add(mutation);
    if (error === null) {
      if (retry) forget(qc, retry.id);
      const { variables } = mutation.state;
      if (hasKey(variables)) settleKey(qc, variables.idempotencyKey);
      /* The form that would have said it is long gone, and the person has seen that month closed. */
      const closedMonth = closedMonthOf(answer);
      if (closedMonth) tellLate({ kind: 'inflow', closedMonth });
      return savers.get(qc)?.();
    }
    const reason = reasonOf(error);
    console.warn('A write made offline was not saved', mutationKey, reason.code);
    // Told here alone, not by a form that still waits for it. A write sent
    // again from the list is the list's own, and its refusal goes back to it.
    if (!retry) markListed(error);
    keep(
      qc,
      asTyped({
        ...refusalIdentity(mutation),
        mutationKey,
        variables: mutation.state.variables,
        ...reason,
        refusedAt: Date.now(),
      }),
    );
    await savers.get(qc)?.();
  };
  cache.config.onSettled = async (...args) => {
    await commit(args[4], args[1], args[0]);
    return previous?.(...args);
  };
  return () => {
    cache.config.onSettled = previous;
    stopCache();
    stopOnline();
    stopSession();
    for (const stop of standing.values()) stop();
    queueStuck.value = false;
  };
}

/**
 * Takes out of the queue every create parked for longer than the server
 * remembers its Idempotency-Key, and keeps it in the unsaved list instead
 * (decided by the owner on 2026-12-03, ADR 0013).
 *
 * The first attempt of such a write may have reached the journal with only its
 * answer lost. While the key lives, a repeat gets that first answer back
 * (ADR 0007); once it is gone, a repeat writes a second row, and nothing would
 * tell the person. So it is not sent. The list shows it, and the person, who
 * can check the journal, sends it again, puts it right or lets it go.
 *
 * Only a write that carries a key is held to it: a correction or a deletion
 * sets a state, and sending it twice writes the same thing (ADR 0008). Its age
 * is counted from when the person made it, which a write restored from
 * IndexedDB keeps. Call it before the parked writes are resumed, once the cache
 * is claimed for whoever is signed in: the writes left then are theirs. Logged
 * by key and code alone.
 */
export function setAsideExpiredWrites(qc: QueryClient): void {
  const now = Date.now();
  const cache = qc.getMutationCache();
  for (const m of cache.getAll()) {
    const { isPaused, submittedAt, variables } = m.state;
    if (!isPaused || !hasKey(variables) || now - submittedAt <= KEY_LIFETIME) continue;
    setAside(qc, m, 'expired');
  }
}

/**
 * Moves a write out of the queue into the unsaved list, for the person to
 * decide on. Listed before it leaves the queue: a save between the two would
 * hold it twice, never nowhere.
 */
export function setAside(qc: QueryClient, m: Mutation, code: string): void {
  const mutationKey = m.options.mutationKey ?? [];
  console.warn('A write made offline was not saved', mutationKey, code);
  keep(qc, {
    ...refusalIdentity(m),
    mutationKey,
    variables: m.state.variables,
    status: null,
    code,
    refusedAt: Date.now(),
  });
  qc.getMutationCache().remove(m);
}

/** The closed month a new Inflow has gone into, as the server says it. */
const closedMonthOf = (answer: unknown): string | undefined =>
  typeof answer === 'object' &&
  answer !== null &&
  'closedMonth' in answer &&
  typeof answer.closedMonth === 'string'
    ? answer.closedMonth
    : undefined;

const hasKey = (variables: unknown): variables is { idempotencyKey: string } =>
  typeof variables === 'object' &&
  variables !== null &&
  'idempotencyKey' in variables &&
  typeof variables.idempotencyKey === 'string';

/**
 * What is sent again. An edit refused because its record was changed elsewhere goes
 * out over the record the card has shown beside it, as the card has shown it. So does
 * a deletion, which has nothing to write over it.
 */
function madeAgain({ variables, changed }: UnsavedWrite, over = changed?.mine): unknown {
  if (!changed || !over || typeof variables !== 'object') return variables;
  const { edit } = variables as { edit?: EditStamp };
  if (!edit) return variables;
  const now = changed.now ?? {};
  /* What it leaves on the Accounts is another amount now, and only the server knows it. */
  return 'input' in variables!
    ? { ...variables, input: over, edit: editOver(edit.record, now, over), moves: undefined }
    : { ...variables, edit: deletionOver(edit.record, now) };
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
 * a refusal puts it back where it was, with the new reason. One made over a record
 * that was changed elsewhere since is made over that one (`madeAgain`). Resolves like a
 * form's write: `'sent'` or `'parked'`; rejects when it is refused again.
 */
export function retryUnsaved(
  qc: QueryClient,
  id: string,
  over?: Conflict['mine'],
): Promise<WriteOutcome> {
  return sendUnsaved(qc, id, (write) => madeAgain(write, over));
}

/**
 * What the person says to a question about balances: the balance with all that has come
 * since, what they typed as it is, or an Inflow left off the Account that counts it.
 */
export type MovedAnswer = 'together' | 'typed' | 'apart';

/**
 * Sends a write refused over a balance the way the person has chosen, over the balances
 * the card has shown them. What has come since the card is asked about anew.
 */
export function answerMoved(
  qc: QueryClient,
  id: string,
  choice: MovedAnswer,
): Promise<WriteOutcome> {
  return sendUnsaved(qc, id, ({ variables, moved = [], refusedAt }) => {
    const vars = variables as { input: Record<string, unknown> } & WrittenVars;
    if (choice === 'apart') {
      const input = { ...vars.input };
      delete input.accountId;
      delete input.creditedAmount;
      return { ...vars, input, answer: undefined };
    }
    const input = { ...vars.input };
    /* It is what is on the Account as of the question, whatever day was typed. */
    delete input.recordedAt;
    const over = moved.flatMap(({ accountId, entryId }) =>
      entryId === null ? [] : [{ accountId, entryId }],
    );
    const [asked] = moved;
    const answer: WrittenVars['answer'] = { at: refusedAt, over };
    if (choice === 'together' && asked?.together) {
      answer.typed = String(input.amount);
      answer.since = { since: asked.since, more: asked.more };
      input.amount = asked.together;
    }
    return { ...vars, input, answer };
  });
}

/**
 * Asked again after «they are not in it», the question is about all that has come since the
 * person typed their number, and shows that number: the sum was the app's, not theirs. What
 * has come since then is not in what they typed either.
 */
function asTyped(write: UnsavedWrite): UnsavedWrite {
  const { input, answer, ...vars } = write.variables as {
    input: Record<string, unknown>;
  } & WrittenVars;
  const [asked] = write.moved ?? [];
  if (!asked || !answer?.since || answer.typed === undefined) return write;
  const all = [...asked.since, ...answer.since.since];
  const since = all.slice(0, MOVED_BY_SHOWN);
  const more = asked.more + answer.since.more + all.length - since.length;
  return {
    ...write,
    variables: { ...vars, input: { ...input, amount: answer.typed } },
    moved: [{ ...asked, since, more }],
  };
}

export function sendUnsaved(
  qc: QueryClient,
  id: string,
  again: (write: UnsavedWrite) => unknown,
): Promise<WriteOutcome> {
  const write = unsavedWrites(qc).find((w) => w.id === id);
  if (!write) return Promise.resolve('sent');
  const mutation = qc.getMutationCache().build<unknown, Error, unknown, unknown>(qc, {
    mutationKey: write.mutationKey,
    meta: { retryOf: { id: write.id, madeAt: write.madeAt }, retryAttempt: crypto.randomUUID() },
  });
  unattended.add(mutation);
  const state = followWrite(mutation);
  // A retry retired before its turn never runs and its TanStack promise
  // never settles. Release the button just as for an already absent card.
  let release!: () => void;
  const retired = new Promise<void>((resolve) => {
    release = resolve;
  });
  const stop = qc.getMutationCache().subscribe((event) => {
    if (event.mutation !== mutation) return;
    if (event.type === 'updated') state.update();
    if (event.type === 'removed') {
      if (unsavedWrites(qc).includes(write)) forget(qc, id);
      release();
    }
  });
  return settledOrParked(Promise.race([mutation.execute(again(write)), retired]), state)
    .then((outcome) => {
      if (outcome === 'parked') forget(qc, id);
      return outcome;
    })
    .finally(stop);
}

/**
 * The person lets the record be as it is now, where the two part. What of their edit
 * nobody else has touched is not in question, and goes out; with none, the card goes.
 */
export function keepPresent(qc: QueryClient, id: string): Promise<WriteOutcome> {
  const rest = unsavedWrites(qc).find((w) => w.id === id)?.changed?.rest;
  if (rest && Object.keys(rest).length > 0) return retryUnsaved(qc, id, rest);
  forget(qc, id);
  return Promise.resolve('sent');
}

/** The person decided an unsaved write is not needed: it is forgotten, and nothing is sent. */
export function dismissUnsaved(qc: QueryClient, id: string): void {
  forget(qc, id);
}
