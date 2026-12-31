import {
  focusManager,
  hydrate,
  onlineManager,
  type Mutation,
  type QueryClient,
} from '@tanstack/vue-query';
import { caught } from '../errors/caught';
import { queueOf, writeId, writeIdOf, type SharedCache, type StoredWrite } from './other-tabs';
import { readAgain } from './refreshed';
import { PENDING_IDS_KEY } from './pending-ids';
import { mayWait, SessionMutationCache } from './session-hold';
import { withinQueueDeadline, type TabsAround, type ThisTab } from './tabs';
import {
  isWaitedFor,
  ownerOf,
  retryOf,
  setAside,
  setAsideExpiredWrites,
  UNSAVED_KEY,
  unsavedWrites,
} from './unsaved-writes';
import { seenInOtherTabs } from './written';

type AnyMutation = Mutation<unknown, Error, unknown, unknown>;

/** Held by the one tab whose turn it is to send a queue's writes. */
const QUEUE_LOCK = 'magermoney:queue:';

/** What the turns need from the tab they run in. */
export interface TurnsOptions {
  shared: SharedCache;
  tab: ThisTab;
  signedIn: () => string | null;
  /** Writes the cache to the device now, so that the next tab in turn sees what this one sent. */
  save: () => Promise<void>;
}

export interface QueueTurns {
  /** From now on the tab takes turns: once the cache is claimed, or it would send someone else's writes. */
  start(): void;
  stop(): void;
}

/**
 * A write another tab holds that this tab may take: one its tab left behind
 * when it closed, or one that names no tab, or one a tab out of sight has
 * parked, which no form there waits for.
 */
const mayTake = (write: StoredWrite, { open, shown }: TabsAround): boolean =>
  write.holder === undefined ||
  !open.has(write.holder) ||
  (!shown.has(write.holder) && write.waitedFor !== true);

/**
 * The tabs open on one device take turns at each queue of writes (ADR 0018),
 * so that every write goes out once, from one tab, and the writes of one queue
 * go out in the order they were made, whichever tab made them.
 *
 * A queue is a scope (the journal, the profile). The tab whose turn it is
 * holds the queue's Web Lock. It takes the writes no open tab can send — those
 * of a tab that has closed, or parked in a tab out of sight with no form
 * waiting for them — and sends the queue's oldest writes while they are its
 * own. When another open tab holds an older one, it lets the lock go and waits
 * for that tab to send it: word from it, or its closing, starts the next turn.
 * The cache is written before the lock goes, so the next tab sees what was
 * sent.
 *
 * A visible signed-in tab can recover a closed tab's writes even offline:
 * a fallback read at startup restored only the answers. Sending and taking
 * writes from a live background tab still require a connection. A tab out of sight
 * leaves its parked writes to the one in view. A tab out of sight still reads
 * the store when the others give word, to let go of the writes they took from
 * it. It neither sends nor rolls them back: the tab that took them sends them,
 * and the screens here are fetched again.
 */
export function takeTurns(qc: QueryClient, options: TurnsOptions): QueueTurns {
  const { shared, tab, signedIn, save } = options;
  const cache = qc.getMutationCache();
  /** The one write this tab may send now. */
  let granted: AnyMutation | undefined;
  let started = false;
  let stopped = false;
  let running = false;
  let again = false;
  const aborts = new Set<() => void>();

  const pending = (queue?: string): AnyMutation[] =>
    cache
      .getAll()
      .filter(
        (m) =>
          mayWait(m) &&
          m.state.status === 'pending' &&
          (queue === undefined || queueOf(m.options.scope) === queue),
      )
      .sort((a, b) => a.state.submittedAt - b.state.submittedAt);
  const ours = () => pending().map(writeIdOf);
  const canTake = () =>
    started &&
    !stopped &&
    tab.visibility.isShown() &&
    focusManager.isFocused() &&
    signedIn() !== null;
  const canSend = () => canTake() && onlineManager.isOnline();

  if (cache instanceof SessionMutationCache) cache.inTurns((m) => m === granted);
  shared.knowWaited((write) => {
    const id = writeId(write);
    const m = cache.getAll().find((x) => writeIdOf(x) === id);
    return m !== undefined && isWaitedFor(m);
  });
  const stopTaken = shared.onTaken((ids, unsure) => {
    let any = false;
    for (const m of cache.getAll())
      if (m !== granted && ids.has(writeIdOf(m))) {
        // No other tab has it to send. Only the person can say if it was saved.
        if (unsure) setAside(qc, m, 'owner_changed');
        else cache.remove(m);
        any = true;
      }
    if (any) void qc.invalidateQueries();
  });

  /** Lets the write go, and waits until it has been answered, or paused again, or let go of. */
  const send = (m: AnyMutation): Promise<void> =>
    new Promise<void>((resolve) => {
      granted = m;
      const done = () => {
        stopWatching();
        aborts.delete(done);
        if (granted === m) granted = undefined;
        resolve();
      };
      const stopWatching = cache.subscribe((event) => {
        if (event.mutation !== m) return;
        if (
          event.type === 'removed' ||
          m.state.status !== 'pending' ||
          (event.type === 'updated' && event.action.type === 'pause')
        )
          done();
      });
      aborts.add(done);
      m.continue().catch(() => undefined);
    });

  // While offline, wait for a positive signal that the holder has gone.
  // Never take a write from a live window, even one in the background.
  const leftBehind = (w: StoredWrite) => w.holder === undefined || tab.hasClosed(w.holder);

  /** This tab's turn at `queue`, with its lock held. */
  const turn = async (queue: string): Promise<void> => {
    const me = signedIn();
    if (me === null || !canTake()) return;
    const around = canSend() ? await withinQueueDeadline(() => tab.around()) : undefined;
    if (!canTake() || signedIn() !== me) return;
    const isTheirs = (w: StoredWrite) => ownerOf(w.state.variables) === me;
    const { taken, others, owner, sentIds } = await shared.look(
      queue,
      (w) => isTheirs(w) && (around && canSend() ? mayTake(w, around) : leftBehind(w)),
      ours(),
    );
    // Already ours on disk. A lapsed session holds the writes for their
    // owner. Dropping them here would erase them on the next save.
    const current = signedIn();
    if (stopped || (current !== null && current !== me)) return;
    // A correction may name its row by a pending id another tab saw answered.
    if (owner === me && sentIds)
      qc.setQueryData<object>(PENDING_IDS_KEY, (ids) => ({ ...sentIds, ...ids }));
    if (taken.length > 0) {
      hydrate(qc, { mutations: taken, queries: [] });
      setAsideExpiredWrites(qc);
    }
    const ahead = others.filter(isTheirs);
    /* The person may have changed while the queue was looked at. */
    if (signedIn() === me) seenInOtherTabs(qc, ahead);
    for (const w of ahead) if (w.holder !== undefined) tab.whenClosed(w.holder, kick);
    const oldestAhead = Math.min(...ahead.map((w) => w.state.submittedAt));
    let sent = false;
    for (;;) {
      const [next] = pending(queue);
      if (!next || next.state.submittedAt > oldestAhead || !canSend()) break;
      if (retryOf(next.meta)) {
        // The transaction may retire this click if another window already
        // moved the same version out of the list. Only grant it after that.
        await save();
        if (!canSend() || !shared.lastSaveSucceeded()) break;
        if (!cache.getAll().includes(next)) continue;
      }
      await send(next);
      sent = true;
      if (next.state.status === 'pending') break;
    }
    // A tab being closed writes nothing more: its cache is already on its way out.
    if (!stopped && (sent || taken.length > 0)) await save();
  };

  // Keep the debt until this window can read without overwriting its own
  // optimistic changes. Reading a family never creates a new queue marker.
  const due = new Map<string, string>();
  let reader: string | null = null;
  const round = async (): Promise<void> => {
    const who = signedIn();
    const { writes: others, retired, changed } = await shared.others(ours(), who);
    if (stopped) return;
    // Drop stale actions on return even if the tab missed the broadcast.
    // A retry still waiting here keeps its own disabled button until it settles.
    const cards = unsavedWrites(qc);
    if (cards.length) {
      const retrying = new Set(pending().map((m) => retryOf(m.meta)?.id));
      const current = cards.filter((card) => retrying.has(card.id) || !retired(card));
      if (current.length !== cards.length) qc.setQueryData(UNSAVED_KEY, current);
    }
    const me = signedIn();
    if (reader !== me) due.clear();
    reader = me;
    if (me === who) for (const [family, queue] of changed) due.set(family, queue);
    const theirs = others.filter((w) => ownerOf(w.state.variables) === me);
    /* Also with no connection: once there is one, the other tab may have sent them. */
    if (me !== null) seenInOtherTabs(qc, theirs);
    if (!canTake()) return;
    for (const w of theirs) if (w.holder !== undefined) tab.whenClosed(w.holder, kick);
    const online = canSend();
    const queues = new Set(
      (online ? theirs : theirs.filter(leftBehind)).map((w) => queueOf(w.scope)),
    );
    if (online) for (const m of pending()) queues.add(queueOf(m.options.scope));
    for (const queue of queues) {
      if (!canTake()) return;
      await tab.locks.request(QUEUE_LOCK + queue, {}, () => turn(queue));
    }
    if (!canSend() || signedIn() !== me) return;
    for (const [family, queue] of due) {
      if (pending(queue).length) continue;
      due.delete(family);
      void readAgain(qc, [family]);
    }
  };

  /** Takes a turn now, or once more after the one under way. */
  function kick(): void {
    if (!started || stopped) return;
    if (running) {
      again = true;
      return;
    }
    running = true;
    void (async () => {
      try {
        do {
          again = false;
          try {
            await round();
          } catch (error) {
            // A signal during the failed turn still gets its turn after unlock.
            // By its name alone: what the writes carry is the person's money.
            caught(error, 'Could not take a turn at sending the writes');
            console.error(
              'Could not take a turn at sending the writes',
              error instanceof Error ? error.name : 'unknown',
            );
          }
        } while (again && !stopped);
      } finally {
        running = false;
      }
    })();
  }

  const unsubscribe = [
    cache.subscribe((event) => {
      if (!event.mutation || !mayWait(event.mutation)) return;
      if (event.type === 'added' || (event.type === 'updated' && event.action.type === 'pause'))
        kick();
    }),
    onlineManager.subscribe(kick),
    focusManager.subscribe(kick),
    tab.signals.listen(kick),
    tab.visibility.subscribe(() => {
      // Out of sight, a tab says which of its writes a form still waits for: the others take the rest.
      // Until restore and claim, this window only has an empty cache.
      if (started && !tab.visibility.isShown()) void save().catch(() => undefined);
      kick();
    }),
    stopTaken,
  ];

  return {
    start() {
      started = true;
      kick();
    },
    stop() {
      stopped = true;
      granted = undefined;
      for (const stop of unsubscribe) stop();
      for (const abort of [...aborts]) abort();
    },
  };
}
