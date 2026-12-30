import {
  onlineManager,
  useMutation,
  useQueryClient,
  type QueryClient,
  type QueryKey,
} from '@tanstack/vue-query';
import { ApiError, isNetworkFailure, isUnanswered } from './client';
import { deletionOver, sendDeletion, type EditStamp, type SeenRecord } from './edits';
import { reread } from './refreshed';
import { useWriteWait } from './use-write-wait';
import { afterWaiting, SilentWriteError } from './write-time';

/**
 * A delete went out and what came of it never came back. The record may be
 * gone. It is a `TypeError`, as the lost request behind it is, so it is sent
 * again by the same rule: deleting twice does no more than deleting once.
 */
export class DeletionUnknownError extends TypeError {
  /** Whether the record is gone, once the server says so after all. Never settles if it does not. */
  readonly answered: Promise<boolean>;
  constructor(cause: unknown) {
    super('The answer to a delete was lost', { cause });
    this.name = 'DeletionUnknownError';
    this.answered = (
      cause instanceof SilentWriteError ? cause : new SilentWriteError()
    ).answer.then(({ ok, status }) => ok || status === 404);
  }
}

/**
 * How long the outcome of a delete waits for its lists. The words of a refusal
 * are better with them, but the server has answered: a list that says nothing
 * must not keep that back for the minute a read may take. It goes on by itself.
 */
export const REREAD_FOR = 3_000;
const forAWhile = (read: Promise<void>) =>
  new Promise<void>((resolve) => {
    const stop = afterWaiting(REREAD_FOR, resolve);
    void read.then(() => (stop(), resolve()));
  });

/** One press of «Delete», with every attempt the client makes at it. */
interface Deletion<S> {
  id: string;
  /** The record as the question has named it. */
  seen: S;
  /** Which version of the record the person has decided about (ADR 0031). */
  over: EditStamp | undefined;
  /** Some attempt may have reached the server, whatever became of the later ones. */
  mayBeDone: boolean;
}

/** Whether the server may have done what was asked, though all we have is this failure. */
function mayBeDone(e: unknown, sentOffline: boolean): boolean {
  if (isNetworkFailure(e)) return !(sentOffline && !onlineManager.isOnline());
  /* Not the API's own words: something on the way gave up, or answered in its place. */
  if (isUnanswered(e)) return true;
  return e instanceof ApiError && (e.status < 400 || e.status === 502 || e.status === 504);
}
/** The API looked at the record and left it: these it says only over one that is there. */
const isKept = (e: unknown) => e instanceof ApiError && [400, 409, 422].includes(e.status);

/**
 * Deleting a record that has no place in the offline queue. What the person is
 * told rests on whether the request can have arrived:
 *
 * - The server does not have the record (404): it is deleted. Most often by the
 *   first attempt, whose answer was lost and which was sent again.
 * - Nothing left the device: nothing was deleted (`isNetworkFailure`).
 * - It left and there is no answer: nobody here knows (`DeletionUnknownError`).
 * - Somebody has changed the record since the person saw it: it is there, and they
 *   are asked again over what it is now (`RecordChangedError`, `useDeleteQuestion`).
 *
 * `deleteErrorKeyFor` has the words for each.
 */
export function useDeletion<S extends SeenRecord & { id: string }>(
  /** `seen` is what the question has shown, for what the server compares past the version. */
  send: (id: string, version: string | undefined, seen: S) => Promise<unknown>,
  {
    record,
    drop,
    lists,
  }: {
    /** Whose edits the person may have on the way: `goals`. */
    record: string;
    /** Takes the record off the lists at once: the next screen has to be without it. */
    drop: (client: QueryClient, id: string) => void;
    /** Read again afterwards, whatever came of it: the record's own one first. */
    lists: readonly QueryKey[];
  },
) {
  const qc = useQueryClient();
  const wait = useWriteWait();
  const m = useMutation({
    mutationFn: async (deletion: Deletion<S>): Promise<void> => {
      const sentOffline = !onlineManager.isOnline();
      try {
        await sendDeletion(deletion.over, (version) => send(deletion.id, version, deletion.seen));
      } catch (e) {
        if (e instanceof ApiError && e.status === 404) return;
        deletion.mayBeDone ||= mayBeDone(e, sentOffline);
        if (!deletion.mayBeDone || isKept(e)) throw e;
        const unknown = new DeletionUnknownError(e);
        void unknown.answered.then((deleted) => {
          if (deleted) drop(qc, deletion.id);
        });
        throw unknown;
      }
    },
    onSuccess: (_answer, { id }) => drop(qc, id),
    /* The record's own list has lost it already; the others may have held on to it. */
    onSettled: (_answer, failure) =>
      forAWhile(
        reread(qc, undefined, failure, { answered: lists.slice(0, 1), unknown: lists.slice(1) }),
      ),
  });
  return {
    /** `seen` is the record as the question about it has named it. */
    remove: (seen: S) => {
      const { id } = seen;
      const over = deletionOver(`${record}/${id}`, seen);
      return m.mutateAsync({ id, seen, over, mayBeDone: false }).finally(wait.begin());
    },
    isPending: m.isPending,
  };
}
