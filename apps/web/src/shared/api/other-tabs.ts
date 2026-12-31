import { ref, shallowRef } from 'vue';
import type { DehydratedState, Mutation, QueryClient } from '@tanstack/vue-query';
import type { PersistedClient, Persister } from '@tanstack/query-persist-client-core';
import { caught } from '../errors/caught';
import { answerVersions, mergeAnswers } from './answer-cache';
import { CACHE_OWNER_KEY } from './cache-owner';
import { StorageTimeoutError } from './financial-storage';
import { PENDING_IDS_KEY } from './pending-ids';
import { withinQueueDeadline, type QueueWatchdog, type TabsAround, type TabSignals } from './tabs';
import { ownerOf, retryOf, UNSAVED_KEY, type UnsavedWrite } from './unsaved-writes';

/** Where the cache is kept on the device. `createAsyncStoragePersister` put it there first: it must never change. */
const CACHE_STORAGE_KEY = 'REACT_QUERY_OFFLINE_CACHE';

/**
 * The device's IndexedDB, one string per key. `update` reads and writes in one
 * readwrite transaction, and IndexedDB runs those one at a time on a store,
 * whichever tab opened them.
 */
export interface DeviceStore {
  get(key: string): Promise<string | undefined>;
  update(key: string, updater: (stored: string | undefined) => string | undefined): Promise<void>;
}

/** The session every tab on the device shares, as the composition root reads it. */
export interface DeviceOwner {
  /** Who is signed in on the device now. `undefined` when nobody is, or when it cannot be read. */
  read(): string | undefined;
  /** This tab's person is not the one signed in any more: the tab has to follow the session. */
  changed(): void;
}

export type DehydratedWrite = DehydratedState['mutations'][number];
type AnyMutation = Mutation<unknown, Error, unknown, unknown>;
/** What tells one write from another, stored or in memory. */
type WriteParts = Pick<DehydratedWrite, 'mutationKey' | 'scope' | 'meta'> & {
  state: Pick<DehydratedWrite['state'], 'submittedAt' | 'variables'>;
};
// One marker per query family, never the variables of a write. A frozen tab
// can miss both the arrival and the departure of a write.
type Families = (write: StoredWrite) => string[];
type Revision = { queue: string; tab: string; number: number };
type Snapshot = PersistedClient & { drained?: Record<string, Revision> };
type DehydratedQuery = DehydratedState['queries'][number];

/**
 * A write as the device stores it. With Web Locks (ADR 0018) it also says
 * which tab holds it — the only tab that may send it — and whether a form in
 * that tab still waits for it. A write stored before that, or by a tab
 * without Web Locks, names no tab, and any tab may take it. Stored on the
 * device: the field names must never change.
 */
export type StoredWrite = DehydratedWrite & { holder?: string; waitedFor?: true };

/**
 * What tells one write from another across tabs. TanStack does not store a
 * mutation's id, so it is what the write is: its key, its queue, when it was
 * made and what it sends. Not its snapshot (`context`), which a carried write
 * loses (`acrossReleases`). A manual retry has its own stable attempt id:
 * TanStack sets submittedAt again once onMutate returns its snapshot.
 * Never logged: the variables hold amounts.
 */
export const writeId = ({ mutationKey, scope, state, meta }: WriteParts): string =>
  typeof meta?.retryAttempt === 'string'
    ? meta.retryAttempt
    : JSON.stringify([mutationKey, scope?.id, state.submittedAt, state.variables]);

/** The same, for a write in a tab's memory: what it is stored as. */
export const writeIdOf = ({ options, state }: Pick<AnyMutation, 'options' | 'state'>): string =>
  writeId({ mutationKey: options.mutationKey, scope: options.scope, meta: options.meta, state });

/** An optimistic snapshot belongs to the answers its tab patched (ADR 0009). */
const withoutSnapshot = (write: StoredWrite): StoredWrite => ({
  ...write,
  state: { ...write.state, context: undefined },
});

/** A stored write as TanStack restores it: without what only the device's tabs read. */
const asRestored = (write: StoredWrite): DehydratedWrite => {
  const restored = { ...write };
  delete restored.holder;
  delete restored.waitedFor;
  return restored;
};

const sameKey = (a: readonly unknown[], b: readonly unknown[]): boolean =>
  JSON.stringify(a) === JSON.stringify(b);

const queryOf = (client: PersistedClient, key: readonly unknown[]): DehydratedQuery | undefined =>
  client.clientState.queries.find(({ queryKey }) => sameKey(queryKey, key));

const unsavedOf = (client: PersistedClient): UnsavedWrite[] => {
  const list: unknown = queryOf(client, UNSAVED_KEY)?.state.data;
  return Array.isArray(list)
    ? list.filter((w): w is UnsavedWrite => typeof w === 'object' && w !== null)
    : [];
};

const pendingIdsOf = (query: DehydratedQuery | undefined): object | undefined => {
  const ids = query?.state.data;
  return typeof ids === 'object' && ids !== null ? ids : undefined;
};

/** Whose the cache says it is (`claimCache`), or `undefined` when it does not say. */
const ownerOfCache = (client: PersistedClient): unknown =>
  queryOf(client, CACHE_OWNER_KEY)?.state.data;

/**
 * Which claim the stored cache is under: its person and when they took it.
 * Tabs of one person keep the stored record as it is, so another time means
 * that someone else had the device in between, and that this person's earlier
 * writes left the store with them (ADR 0011).
 */
const claimOf = (client: PersistedClient | undefined): string | undefined => {
  const state = client && queryOf(client, CACHE_OWNER_KEY)?.state;
  return state?.data === undefined ? undefined : JSON.stringify([state.data, state.dataUpdatedAt]);
};

/** Writes ever held, and the versions in the last committed local list. */
interface Held {
  answers?: ReturnType<typeof answerVersions>;
  writes: Set<string>;
  unsaved: Map<string, string>;
}

const version = (card: UnsavedWrite) => card.revision ?? card.id;
const versions = (client: PersistedClient) =>
  new Map(unsavedOf(client).map((card) => [card.id, version(card)]));

const hold = (held: Held, client: PersistedClient): void => {
  for (const write of client.clientState.mutations) held.writes.add(writeId(write));
  held.unsaved = versions(client);
  held.answers = answerVersions(client);
};

/**
 * Apply the local list's changes since restore or the last successful save.
 * Reading another window's entry during a merge gives us no right to remove
 * it. Likewise an unchanged local copy cannot undo another window's removal.
 */
function mergeCards(
  before: ReadonlyMap<string, string>,
  local: UnsavedWrite[],
  stored: UnsavedWrite[],
  writes: StoredWrite[],
): UnsavedWrite[] {
  const cards = new Map(stored.map((card) => [card.id, card]));
  const current = new Map(local.map((card) => [card.id, card]));
  for (const [id, revision] of before) {
    const card = cards.get(id);
    if (!current.has(id) && card && version(card) === revision) cards.delete(id);
  }
  for (const card of local) {
    if (before.get(card.id) !== version(card)) cards.set(card.id, card);
  }
  // The button may still be waiting in memory. On disk only the queued
  // retry represents the write until the answer replaces it or clears it.
  for (const write of writes) {
    const retry = retryOf(write.meta);
    if (retry) cards.delete(retry.id);
  }
  return [...cards.values()].sort((a, b) => a.refusedAt - b.refusedAt);
}

/**
 * What a tab with Web Locks adds to a save (ADR 0018): its name on its
 * writes, and what another tab has taken from it.
 */
export interface TabMark {
  me: string;
  /** Whose writes this tab keeps (`claimCache`): only a store of theirs says what another tab took. */
  owner: unknown;
  /** The writes this tab stored under its name and has not let go of. */
  mine: ReadonlySet<string>;
  /** Writes another tab took from this one: they never go back into the store from here. */
  lost: ReadonlySet<string>;
  /** Whether a form in this tab still waits for the write. */
  waitedFor(write: DehydratedWrite): boolean;
}

/**
 * Whether another tab has taken this tab's write: the store gives it to
 * another tab, or no longer has it although this tab stored it — the tab that
 * took it has sent it since. Only a readable store says so.
 */
const isTaken = (
  id: string,
  stored: ReadonlyMap<string, StoredWrite>,
  storedOwner: unknown,
  { me, owner, mine, lost }: TabMark,
): boolean => {
  if (lost.has(id)) return true;
  const write = stored.get(id);
  if (write) return write.holder !== undefined && write.holder !== me;
  // A tab claimed for someone else stores only their writes: an absence there says nothing.
  return storedOwner === owner && mine.has(id);
};

/**
 * Which of `ours` another tab has taken, by the stored cache: the tab lets
 * them go, without sending them.
 */
export function takenFrom(
  ours: readonly string[],
  stored: PersistedClient | undefined,
  mark: TabMark,
): Set<string> {
  if (!stored) return new Set();
  const byId = new Map(stored.clientState.mutations.map((w) => [writeId(w), w as StoredWrite]));
  const storedOwner = ownerOfCache(stored);
  return new Set(ours.filter((id) => isTaken(id, byId, storedOwner, mark)));
}

/** A query of the cache being written with other data, or the other cache's when it has none. */
const withData = (
  main: DehydratedQuery | undefined,
  other: DehydratedQuery | undefined,
  data: unknown,
): DehydratedQuery | undefined => {
  const query = main ?? other;
  return query && { ...query, state: { ...query.state, data } };
};

/**
 * This tab's cache, with what only the other tabs had added to what is stored.
 *
 * Every tab saves the whole cache under one key. Saved as it is, a tab's cache
 * would replace another tab's writes parked offline, its unsaved list and its
 * pending ids, which exist nowhere else. So a save keeps what is stored that
 * this tab never had, and the pending ids, which only ever grow. Each
 * refusal has its own version, even on a retry of the same write (mergeCards).
 *
 * The cache is one person's (ADR 0011). A tab claimed for someone writes that
 * person's owner, time stamp and release. It merges answers and pending ids
 * only with the same person's snapshot and keeps only stored writes and
 * entries that name them. A tab claimed for nobody does not decide
 * whose the cache is: when the stored one says, it stays as it was, and the
 * tab adds the writes and entries it has of that person's. Only when neither
 * says is everything kept, for the claim that follows to sort out, as for a
 * cache written before owners were kept.
 *
 * The writes are ordered by when they were made, so the journal's queue
 * replays them in that order on the next start; the unsaved list by when each
 * was refused, oldest first, as it keeps them.
 */
function withOtherTabs(
  ours: PersistedClient,
  stored: Snapshot | undefined,
  held: Held,
  affected: ReadonlySet<unknown>,
  taken: Set<string>,
  mark?: TabMark & { families: Families },
): Snapshot {
  const stamp = (write: DehydratedWrite): StoredWrite => {
    // A replay interrupted in flight must restart paused for the owner and
    // key-lifetime checks. Never change the live mutation's state.
    const parked = write.state.isPaused
      ? write
      : { ...write, state: { ...write.state, isPaused: true } };
    return mark
      ? { ...parked, holder: mark.me, ...(mark.waitedFor(write) ? { waitedFor: true } : {}) }
      : parked;
  };
  stored ??= { ...ours, clientState: { queries: [], mutations: [] } };
  // Moving a card into the queue is a compare-and-swap. A window may have
  // missed the other window's answer and still offer the old Retry button.
  const onDisk = versions(stored);
  const queued = new Set(stored.clientState.mutations.map(writeId));
  const ourWrites = ours.clientState.mutations
    .filter((write) => {
      const id = writeId(write);
      const retry = retryOf(write.meta);
      if (
        retry &&
        !queued.has(id) &&
        held.unsaved.has(retry.id) &&
        held.unsaved.get(retry.id) !== onDisk.get(retry.id)
      )
        taken.add(id);
      return !taken.has(id);
    })
    .map(stamp);
  const owner = ownerOfCache(ours);
  const storedOwner = ownerOfCache(stored);
  const adopting = owner === undefined && storedOwner !== undefined;
  const person = adopting ? storedOwner : owner;
  const isTheirs = (variables: unknown) => person === undefined || ownerOf(variables) === person;
  const main = adopting ? stored : ours;
  /** A write this tab had and let go of stays gone, unless another tab holds it now. */
  const letGo = (write: StoredWrite) =>
    held.writes.has(writeId(write)) &&
    (!mark || write.holder === undefined || write.holder === mark.me);

  // A merge can stamp another release's write with this cache's buster
  // (or the reverse when adopting). The next restore cannot tell them apart.
  const carry = (from: PersistedClient, writes: StoredWrite[]) =>
    from.buster === main.buster ? writes : writes.map(withoutSnapshot);
  const writes = [
    ...carry(
      ours,
      ourWrites.filter((write) => !adopting || isTheirs(write.state.variables)),
    ),
    ...carry(
      stored,
      (stored.clientState.mutations as StoredWrite[]).filter(
        (write) => !letGo(write) && isTheirs(write.state.variables),
      ),
    ),
  ].sort((a, b) => a.state.submittedAt - b.state.submittedAt);

  // Record the change atomically with removing the write. A save which
  // merely repeats the same parked write must not wake the reader.
  const drained = { ...(person === storedOwner ? stored.drained : undefined) };
  if (mark && person === storedOwner) {
    const kept = new Set(writes.map(writeId));
    for (const w of stored.clientState.mutations as StoredWrite[]) {
      if (!letGo(w) || kept.has(writeId(w))) continue;
      for (const kind of mark.families(w))
        drained[kind] = {
          queue: queueOf(w.scope),
          tab: mark.me,
          number: (drained[kind]?.number ?? 0) + 1,
        };
    }
  }

  const unsaved = withData(
    queryOf(main, UNSAVED_KEY),
    queryOf(adopting ? ours : stored, UNSAVED_KEY),
    mergeCards(
      held.unsaved,
      unsavedOf(ours).filter((w) => !adopting || isTheirs(w.variables)),
      unsavedOf(stored).filter((w) => isTheirs(w.variables)),
      writes,
    ),
  );

  const oursIds = adopting ? undefined : queryOf(ours, PENDING_IDS_KEY);
  const storedIds = storedOwner === person ? queryOf(stored, PENDING_IDS_KEY) : undefined;
  const pendingIds = withData(adopting ? storedIds : oursIds, adopting ? undefined : storedIds, {
    ...pendingIdsOf(storedIds),
    ...pendingIdsOf(oursIds),
  });

  const queries = owner
    ? mergeAnswers(main, stored, owner === storedOwner, affected, held.answers)
    : main.clientState.queries;
  // One claim, however many tabs of the person made it (`claimOf`).
  const claim = queryOf(owner === storedOwner ? stored : main, CACHE_OWNER_KEY);
  const merged = [unsaved, pendingIds, claim].filter((query) => query !== undefined);
  return {
    ...main,
    ...(Object.keys(drained).length ? { drained } : {}),
    clientState: {
      ...main.clientState,
      mutations: writes,
      queries: [
        ...queries.filter(
          ({ queryKey }) =>
            ![UNSAVED_KEY, PENDING_IDS_KEY, CACHE_OWNER_KEY].some((key) => sameKey(queryKey, key)),
        ),
        ...merged,
      ],
    },
  };
}

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null;

/** Writes that had not gone out may have been in it, and nobody else can tell. */
const damaged = (): undefined => caught(new Error(), 'The stored cache is damaged') as undefined;

/**
 * A stored cache as far as this release can read it. Another tab's cache is
 * read item by item: a write or a query it cannot read is left out, rather
 * than failing the restore or the save of everything else. Anything that is
 * not a cache at all is `undefined`, and the next save writes over it.
 */
const parse = (raw: string | undefined): Snapshot | undefined => {
  if (raw === undefined) return undefined;
  let client: unknown;
  try {
    client = JSON.parse(raw);
  } catch {
    return damaged();
  }
  const state = isObject(client) ? client.clientState : undefined;
  if (!isObject(state) || !Array.isArray(state.mutations) || !Array.isArray(state.queries))
    return damaged();
  return {
    ...(client as PersistedClient),
    clientState: {
      mutations: state.mutations.filter(
        (write: unknown): write is DehydratedWrite => isObject(write) && isObject(write.state),
      ),
      queries: state.queries.filter(
        (query: unknown): query is DehydratedQuery =>
          isObject(query) && Array.isArray(query.queryKey) && isObject(query.state),
      ),
    },
  };
};

/** This tab, as the shared cache needs it: its name, the tabs around it, and word to them. */
export interface TabOnDevice {
  readonly id: string;
  around(): Promise<TabsAround>;
  readonly signals: TabSignals;
}

/** What a turn of a queue found in the store (ADR 0018). */
export interface QueueLook {
  /** Writes of the queue this tab has just taken, as TanStack restores them, without their snapshot. */
  taken: DehydratedWrite[];
  /** The queue's writes other tabs still hold. */
  others: StoredWrite[];
  /**
   * Whose the stored cache is, and the ids the server gave the rows created
   * offline (`PENDING_IDS_KEY`): a write taken from another tab may name its
   * row by a pending id that only that tab saw answered.
   */
  owner: unknown;
  sentIds: object | undefined;
}

/** The device's one copy of the cache, as one tab shares it with the others. */
export interface SharedCache {
  /** Until it is called, a tab replaces another person's snapshot without asking whose the session is. */
  followDevice(owner: DeviceOwner): void;
  /** The person `owner` signs out in this tab: the next removal takes their cache whoever claimed it. */
  signsOut(owner: unknown): void;
  /** Follow the query families the application's writes actually patch or invalidate. */
  watchWrites(client: QueryClient): void;
  /** TanStack rejected the snapshot. Do not write an empty client over it. */
  protectSnapshot(cause: unknown): void;
  /** Present even if the storage rejected without an error object. */
  restoreFailure(): ErrorOptions | undefined;
  /** An explicit update must not discard writes after a storage failure. */
  lastSaveSucceeded(): boolean;
  /** Variables keep their identity from the mutation through dehydration. */
  hasStored(variables: unknown, submittedAt: number): boolean;
  persister: Persister;
  /**
   * The writes stored that other tabs hold. `ours` are this tab's writes in
   * memory: those another tab has taken are let go of (`onTaken`).
   */
  others(
    ours: readonly string[],
    signedIn: string | null,
  ): Promise<{
    writes: StoredWrite[];
    changed: Map<string, string>;
    /** A previously committed card that no longer exists in this version. */
    retired(card: UnsavedWrite): boolean;
  }>;
  /**
   * Takes, in one transaction, the writes of `queue` that `take` selects and
   * another tab holds, and says which of the queue's other tabs still hold.
   */
  look(
    queue: string,
    take: (write: StoredWrite) => boolean,
    ours: readonly string[],
  ): Promise<QueueLook>;
  /**
   * Told the writes another tab has taken from this one, which this tab lets
   * go of unsent. `unsure` when they left the store with someone else's claim
   * instead: nobody can tell whether they were sent before that.
   */
  onTaken(listener: (ids: ReadonlySet<string>, unsure: boolean) => void): () => void;
  /** How this tab tells whether a form still waits for one of its writes. */
  knowWaited(waitedFor: (write: DehydratedWrite) => boolean): void;
}

/** The queue a write goes out in: its scope, or one shared by the writes without one. */
export const queueOf = (scope: { id: string } | undefined): string => scope?.id ?? '';

/** Who holds which write, and whether a form waits for it: when it changes, the other tabs need word. */
const holdersOf = (client: PersistedClient): string =>
  JSON.stringify(
    (client.clientState.mutations as StoredWrite[]).map((w) => [writeId(w), w.holder, w.waitedFor]),
  );

const withWrites = (client: PersistedClient, mutations: DehydratedWrite[]): PersistedClient => ({
  ...client,
  clientState: { ...client.clientState, mutations },
});

/**
 * This tab's persister over the device's one copy of the cache, which every
 * open tab writes (`withOtherTabs`). Reading what is stored and writing the
 * save are one transaction, so two tabs saving at the same moment — the page
 * hidden as the browser closes both — each keep the other's writes.
 *
 * What the tab restores it has had too: once it sends a restored write, the
 * write leaves the store.
 *
 * With Web Locks (`tab`, ADR 0018) every write the tab stores bears its name,
 * and a tab restores only the writes of tabs that are closed and the writes
 * that name no tab: what a tab still open holds stays with it. Taking is a
 * compare-and-swap inside one transaction, so two tabs opening at once never
 * both take a write. A write another tab has taken is never stored again from
 * here, and the tab is told to let it go. Without Web Locks every write is
 * restored, as before.
 *
 * A save that fails is reported by its error's name alone: the cache holds
 * amounts. The next save writes the whole cache again.
 */
export function sharedWithOtherTabs(
  store: DeviceStore,
  tab?: TabOnDevice,
  startup: (watch: QueueWatchdog) => DeviceStore = () => store,
  families: Families = () => [],
): SharedCache {
  const held: Held = { writes: new Set(), unsaved: new Map() };
  /** The writes this tab last stored under its name. */
  let mine = new Set<string>();
  /** The writes another tab has taken from this one. */
  const lost = new Set<string>();
  let waitedFor: (write: DehydratedWrite) => boolean = () => false;
  /** Whose the cache this tab last saved was. */
  let owner: unknown;
  let affected = new Set<unknown>();
  let stopWatching: (() => void) | undefined;
  /** The claim this tab restored or last saved under. */
  let claim: string | undefined;
  let device: DeviceOwner | undefined;
  let leaving: unknown;
  const listeners = new Set<(ids: ReadonlySet<string>, unsure: boolean) => void>();
  let told = '';
  let seen: Snapshot['drained'];
  // An older sender saves no markers. Remember just the kinds it held,
  // including those seen on restore before filtering out other tabs' writes.
  let waiting = new Map<string, string>();
  const parked = (snapshot: Snapshot) => {
    const kinds = new Map<string, string>();
    for (const w of snapshot.clientState.mutations as StoredWrite[]) {
      if (w.holder !== tab?.id) for (const kind of families(w)) kinds.set(kind, queueOf(w.scope));
    }
    return kinds;
  };
  /** A ref, so that a screen can say when the device refused what this tab holds. */
  const saved = ref(true);
  const committed = shallowRef(new Map<unknown, number>());
  let protectedSnapshot: ErrorOptions | undefined;

  const markOf = (me: string): TabMark => ({
    me,
    owner,
    mine,
    lost,
    waitedFor: (w) => waitedFor(w),
  });
  const letGo = (taken: ReadonlySet<string>, unsure: boolean) => {
    const fresh = [...taken].filter((id) => !lost.has(id));
    if (fresh.length === 0) return;
    for (const id of fresh) lost.add(id);
    for (const listener of listeners) listener(new Set(fresh), unsure);
  };
  /** Someone else had the device since this tab last saved: an absence says nothing about what was sent. */
  const claimedAnew = (stored: PersistedClient | undefined) =>
    claim !== undefined && stored !== undefined && claimOf(stored) !== claim;
  /**
   * Another person's snapshot, or none, gives way only to whoever is signed in
   * on the device (ADR 0011). Any other tab has missed a change of session, and
   * the queue in the snapshot may be the only copy. The session is read inside
   * the transaction, and only when the owners differ.
   */
  const isOutdated = (ours: unknown, stored: PersistedClient | undefined) =>
    device !== undefined &&
    ours !== undefined &&
    (stored && ownerOfCache(stored)) !== ours &&
    device.read() !== ours;
  /** Word to the other tabs, once the store says something new about who holds what. */
  const tell = (client: PersistedClient) => {
    const now = holdersOf(client);
    if (now === told) return;
    told = now;
    tab?.signals.post();
  };
  const read = async (source = store) => parse(await source.get(CACHE_STORAGE_KEY));

  /**
   * Takes the stored writes `take` selects for this tab, in one transaction:
   * a write another tab took in the meantime is not taken twice. Looks first,
   * so that a tab with nothing to take writes nothing.
   */
  const takeOver = async (
    me: string,
    take: (write: StoredWrite) => boolean,
    seen: (stored: PersistedClient) => void,
    source = store,
    watch?: QueueWatchdog,
  ): Promise<StoredWrite[]> => {
    const peek = await read(source);
    watch?.progress();
    if (protectedSnapshot) return [];
    const wanted = (w: StoredWrite) => w.holder !== me && take(w);
    if (!peek || !(peek.clientState.mutations as StoredWrite[]).some(wanted)) {
      if (peek) seen(peek);
      return [];
    }
    const taken: StoredWrite[] = [];
    let written: PersistedClient | undefined;
    await source.update(CACHE_STORAGE_KEY, (raw) => {
      if (protectedSnapshot) throw new Error('Restore abandoned');
      watch?.progress();
      const stored = parse(raw);
      if (!stored) return raw;
      const writes = (stored.clientState.mutations as StoredWrite[]).map((write) => {
        if (!wanted(write)) return write;
        const carried = withoutSnapshot(write);
        taken.push(carried);
        // Taken by a tab in view, which sends it: nobody here waits for it.
        const mine: StoredWrite = { ...carried, holder: me };
        delete mine.waitedFor;
        return mine;
      });
      const next = withWrites(stored, writes);
      seen(next);
      if (taken.length === 0) return raw;
      written = next;
      return JSON.stringify(next);
    });
    // Once the transaction is over: a tab that hears it reads what was written.
    if (protectedSnapshot) return [];
    if (written) tell(written);
    for (const write of taken) {
      held.writes.add(writeId(write));
      mine.add(writeId(write));
      lost.delete(writeId(write));
    }
    return taken;
  };

  const restoreClient = async (watch: QueueWatchdog): Promise<PersistedClient | undefined> => {
    const source = startup(watch);
    let restored: Snapshot | undefined;
    try {
      if (!tab) restored = await read(source);
      else {
        const { open } = await tab.around();
        watch.progress();
        if (protectedSnapshot) return;
        const taken = await takeOver(
          tab.id,
          (w) => w.holder === undefined || !open.has(w.holder),
          (stored) => {
            restored = stored;
            waiting = parked(stored);
          },
          source,
          watch,
        );
        if (restored) restored = withWrites(restored, taken.map(asRestored));
      }
    } catch {
      if (protectedSnapshot) return;
      // Retry the read, never the claim. An unknown set of live tabs is
      // not an empty set. With locks the next queue turn checks again.
      try {
        restored = await read(source);
      } catch (error) {
        // A transaction in another window can delay both reads. Give only
        // a silent fallback one last interval on a fresh connection.
        if (!(error instanceof StorageTimeoutError) || protectedSnapshot) throw error;
        watch.finalRead = true;
        restored = await read(source);
      }
      if (tab && restored) {
        waiting = parked(restored);
        restored = withWrites(restored, []);
      }
    }
    // A late event must never re-enable this client. Retry creates a new one.
    if (protectedSnapshot) return;
    if (restored) {
      seen = restored.drained;
      hold(held, restored);
      claim = claimOf(restored);
    }
    return restored;
  };

  return {
    followDevice(owner) {
      device = owner;
    },
    signsOut(owner) {
      leaving = owner;
    },
    watchWrites(client) {
      stopWatching?.();
      stopWatching = client.getQueryCache().subscribe((event) => {
        if (event.type !== 'updated') return;
        const { action, query } = event;
        // A parked write patches lists before onSettled can invalidate them.
        if (
          (action.type === 'invalidate' || (action.type === 'success' && action.manual)) &&
          client.isMutating()
        )
          affected.add(query.queryKey[0]);
      });
    },
    protectSnapshot(cause) {
      protectedSnapshot ??= { cause };
    },
    restoreFailure: () => protectedSnapshot,
    hasStored: (variables, submittedAt) => committed.value.get(variables) === submittedAt,
    lastSaveSucceeded: () => !protectedSnapshot && saved.value,
    persister: {
      restoreClient: () => withinQueueDeadline(restoreClient),
      async persistClient(client) {
        if (protectedSnapshot) return;
        const changes = affected;
        affected = new Set();
        const ours = ownerOfCache(client);
        const mark = tab && { ...markOf(tab.id), owner: ours, families };
        let taken = new Set<string>();
        let anew = false;
        let written: PersistedClient | undefined;
        try {
          await store.update(CACHE_STORAGE_KEY, (raw) => {
            const stored = parse(raw);
            if (isOutdated(ours, stored)) return raw;
            anew = claimedAnew(stored);
            if (mark) taken = takenFrom(client.clientState.mutations.map(writeId), stored, mark);
            // Cards gone with someone else's claim were not removed by a tab of this person.
            const known = anew ? { ...held, unsaved: new Map<string, string>() } : held;
            written = withOtherTabs(client, stored, known, changes, taken, mark);
            return JSON.stringify(written);
          });
          if (!written) {
            for (const kind of changes) affected.add(kind);
            saved.value = false;
            device?.changed();
            return;
          }
          // A put can still abort. Only a committed holder can lose a write
          // to another tab, and only the submitted list was visible here.
          if (tab)
            mine = new Set(
              (written.clientState.mutations as StoredWrite[])
                .filter((w) => w.holder === tab.id)
                .map(writeId),
            );
          hold(held, client);
          owner = ours;
          claim = ours === undefined ? undefined : claimOf(written);
          saved.value = true;
          committed.value = new Map(
            written.clientState.mutations.map(({ state }) => [state.variables, state.submittedAt]),
          );
          tell(written);
        } catch (error) {
          for (const kind of changes) affected.add(kind);
          saved.value = false;
          caught(error, 'Could not save the cache on the device');
          console.error(
            'Could not save the cache on the device',
            error instanceof Error ? error.name : 'unknown',
          );
          return;
        }
        letGo(taken, anew);
      },
      async removeClient() {
        // Word of a sign-out can arrive after someone has signed in since.
        // What was claimed after this tab's own claim is not its to delete.
        await store.update(CACHE_STORAGE_KEY, (raw) => {
          const current = parse(raw);
          const known = claimOf(current);
          if (!current || known === undefined || known === claim) return undefined;
          return leaving !== undefined && ownerOfCache(current) === leaving ? undefined : raw;
        });
        claim = undefined;
        seen = undefined;
        waiting.clear();
        leaving = undefined;
        mine = new Set();
        committed.value = new Map();
        held.answers?.clear();
        affected.clear();
      },
    },

    async others(ours, signedIn) {
      const changed = new Map<string, string>();
      if (!tab || protectedSnapshot) return { writes: [], changed, retired: () => false };
      // Capture before the read: a refusal committed while reading is new,
      // not a card another window removed.
      const before = held.unsaved;
      const stored = await read();
      const anew = claimedAnew(stored);
      letGo(takenFrom(ours, stored, markOf(tab.id)), anew);
      const current = stored && versions(stored);
      if (stored && !anew && signedIn !== null && ownerOfCache(stored) === signedIn) {
        const next = parked(stored);
        if (!stored.drained) {
          for (const [kind, queue] of waiting) if (!next.has(kind)) changed.set(kind, queue);
        }
        waiting = next;
        for (const [kind, revision] of Object.entries(stored.drained ?? {})) {
          const last = seen?.[kind];
          if (
            revision?.tab &&
            typeof revision.queue === 'string' &&
            revision.tab !== tab.id &&
            (last?.tab !== revision.tab || last?.number !== revision.number)
          )
            changed.set(kind, revision.queue);
        }
        seen = stored.drained;
      } else if (stored && signedIn !== null) {
        waiting.clear();
        seen = undefined;
      }
      return {
        changed,
        writes: ((stored?.clientState.mutations ?? []) as StoredWrite[]).filter(
          (w) => w.holder !== tab.id,
        ),
        retired: (card) =>
          !!stored &&
          !anew &&
          ownerOfCache(stored) === ownerOf(card.variables) &&
          before.get(card.id) === version(card) &&
          current?.get(card.id) !== version(card),
      };
    },

    async look(queue, take, ours) {
      if (!tab || protectedSnapshot)
        return { taken: [], others: [], owner: undefined, sentIds: undefined };
      let others: StoredWrite[] = [];
      let gone = new Set<string>();
      let anew = false;
      let storedOwner: unknown;
      let sentIds: object | undefined;
      const taken = await takeOver(
        tab.id,
        (w) => queueOf(w.scope) === queue && take(w),
        (stored) => {
          gone = takenFrom(ours, stored, markOf(tab.id));
          anew = claimedAnew(stored);
          storedOwner = ownerOfCache(stored);
          sentIds = pendingIdsOf(queryOf(stored, PENDING_IDS_KEY));
          others = (stored.clientState.mutations as StoredWrite[]).filter(
            (w) => queueOf(w.scope) === queue && w.holder !== tab.id,
          );
        },
      );
      letGo(gone, anew);
      return {
        taken: taken.map(asRestored),
        others,
        owner: storedOwner,
        sentIds,
      };
    },

    onTaken(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },

    knowWaited(fn) {
      waitedFor = fn;
    },
  };
}
