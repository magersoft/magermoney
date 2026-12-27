import { get, promisifyRequest, update, type UseStore } from 'idb-keyval';
import { sameVerifier, validBinding, type Binding } from './binding';

/** Each update runs synchronously inside one IndexedDB read/write transaction. */
export interface PrivacyStorage {
  get(owner: string): Promise<unknown>;
  update(owner: string, change: (raw: unknown) => unknown): Promise<void>;
}

// Independent of the financial cache, its buster and its sign-out cleanup.
// createStore caches even a stalled open. Give each attempt its own connection.
const store: UseStore = async (mode, run) => {
  const request = indexedDB.open('magermoney-privacy');
  request.onupgradeneeded = () => request.result.createObjectStore('owners');
  const db = await promisifyRequest<IDBDatabase>(request);
  try {
    return run(db.transaction('owners', mode).objectStore('owners'));
  } finally {
    // close waits for the transaction, including when open succeeded after timeout.
    db.close();
  }
};

export const privacyStorage: PrivacyStorage = {
  get: (owner) => get<unknown>(owner, store),
  update: (owner, change) => update<unknown>(owner, change, store),
};

export interface PrivacyRecord {
  version: 1;
  owner: string;
  hidden: boolean;
  hideGeneration: number;
  /** Which hide made that generation. An older release raises the number and leaves this behind. */
  lastHide?: { id: string; generation: number };
  /** Hides a later show has answered, though they were not kept yet when it was. */
  answered?: string[];
  revision: number;
  binding: Binding | null;
}

/** The name of the last hide, if the record says it for certain. */
export const lastHide = ({ lastHide: last, hideGeneration }: PrivacyRecord) =>
  last?.generation === hideGeneration ? last.id : undefined;

/** Names of tabs that closed before their hide was kept stay behind: only the latest matter. */
const ANSWERED = 16;
/** A list that cannot be read answers nothing, so the late hide hides. */
export const answeredBy = ({ answered }: PrivacyRecord): string[] =>
  Array.isArray(answered) ? answered : [];

const answering = (row: PrivacyRecord, answered: string[]): PrivacyRecord => {
  const next = { ...row, answered };
  if (!answered.length) delete (next as PrivacyRecord).answered;
  return next;
};

/** Hides now. One that a later show has answered only counts: the choice kept since stands. */
export function hiding(prior: PrivacyRecord, id: string): PrivacyRecord {
  const answered = answeredBy(prior);
  const late = answered.includes(id);
  const generation = prior.hideGeneration + 1;
  return answering(
    {
      ...prior,
      hidden: late ? prior.hidden : true,
      hideGeneration: generation,
      lastHide: { id, generation },
    },
    answered.filter((name) => name !== id),
  );
}

/** Shows from now on, and remembers which hides on their way to the device came before that. */
export function showing(prior: PrivacyRecord, heard: Iterable<string>): PrivacyRecord {
  const answered = new Set([...answeredBy(prior), ...heard]);
  answered.delete(lastHide(prior) ?? '');
  return answering({ ...prior, hidden: false }, [...answered].slice(-ANSWERED));
}

export function counter(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
}

export class InvalidPrivacyRecord extends Error {}

/** Only an absent row means a first visit. Never silently overwrite a broken lock. */
export function recordOf(owner: string, raw: unknown, previous?: PrivacyRecord): PrivacyRecord {
  if (raw === undefined)
    return { version: 1, owner, hidden: false, hideGeneration: 0, revision: 0, binding: null };
  const row = raw as Partial<PrivacyRecord> | null;
  if (
    row?.version !== 1 ||
    row.owner !== owner ||
    typeof row.hidden !== 'boolean' ||
    !counter(row.hideGeneration) ||
    (row.hidden && row.hideGeneration === 0) ||
    !counter(row.revision) ||
    (row.binding !== null && (!row.binding || !row.revision || !validBinding(row.binding))) ||
    (previous?.owner === owner &&
      previous.revision === row.revision &&
      !sameVerifier(previous.binding, row.binding))
  )
    throw new InvalidPrivacyRecord('Unreadable privacy settings');
  return row as PrivacyRecord;
}
