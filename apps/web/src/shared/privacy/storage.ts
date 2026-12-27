import { createStore, get, update } from 'idb-keyval';

/** Each update runs synchronously inside one IndexedDB read/write transaction. */
export interface PrivacyStorage {
  get(owner: string): Promise<unknown>;
  update(owner: string, change: (raw: unknown) => unknown): Promise<void>;
}

// Independent of the financial cache, its buster and its sign-out cleanup.
const store = createStore('magermoney-privacy', 'owners');
export const privacyStorage: PrivacyStorage = {
  get: (owner) => get<unknown>(owner, store),
  update: (owner, change) => update<unknown>(owner, change, store),
};

export interface PrivacyRecord {
  version: 1;
  owner: string;
  hidden: boolean;
  hideGeneration: number;
  revision: number;
  /** Opaque to the screen. Only the credential module can interpret a binding. */
  binding: Record<string, unknown> | null;
}

function counter(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
}

export class InvalidPrivacyRecord extends Error {}

/** Only an absent row means a first visit. Never silently overwrite a broken lock. */
export function recordOf(owner: string, raw: unknown): PrivacyRecord {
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
    (row.binding !== null &&
      (typeof row.binding !== 'object' || Array.isArray(row.binding) || !row.revision))
  )
    throw new InvalidPrivacyRecord('Unreadable privacy settings');
  return row as PrivacyRecord;
}
