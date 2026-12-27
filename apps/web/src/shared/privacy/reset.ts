import {
  counter,
  InvalidPrivacyRecord,
  recordOf,
  type PrivacyRecord,
  type PrivacyStorage,
} from './storage';

/** The revision of a stored lock, `null` when the row is damaged, `undefined` without a lock. */
function revisionOf(owner: string, raw: unknown): number | null | undefined {
  try {
    const row = recordOf(owner, raw);
    return row.binding ? row.revision : undefined;
  } catch (error) {
    if (error instanceof InvalidPrivacyRecord) return null;
    throw error;
  }
}

export async function lockRevision(storage: PrivacyStorage, owner: string) {
  return revisionOf(owner, await storage.get(owner));
}

/**
 * Removes PIN and passkey after a fresh sign-in, from a damaged row too. The
 * caller proves the sign-in: the credential API is no help here, because
 * `credentialTarget()` is empty while the row cannot be read.
 *
 * Returns the new revision, or nothing when the lock is not the one the person
 * asked to reset. A readable row must still carry `expected`. A damaged one has
 * nothing left to compare.
 */
export async function resetBinding(
  storage: PrivacyStorage,
  owner: string,
  expected: number | null,
  current: () => boolean,
): Promise<number | undefined> {
  let revision: number | undefined;
  await storage.update(owner, (raw) => {
    const found = revisionOf(owner, raw);
    if (!current() || (found !== null && found !== expected)) return raw;
    const row = raw as Partial<PrivacyRecord> | null;
    const known = (value: unknown) =>
      counter(value) && value < Number.MAX_SAFE_INTEGER ? value : 0;
    // Open tabs may know a higher revision than a damaged row still holds.
    // Revisions grow by one, so the clock is above all of them.
    revision = Math.max(Date.now(), known(expected), known(row?.revision)) + 1;
    // Without the count of hides an open tab would take the next one for an old one.
    const counted = known(row?.hideGeneration) || row?.hideGeneration === 0;
    const hidden = row?.hidden !== false || !counted;
    // A damaged row may hide amounts that nobody hid, or hold an old count. An open
    // tab obeys only a count it has not seen, or its eye would contradict the setting.
    const anew = hidden && (found === null || !counted);
    const hideGeneration = anew ? revision : known(row?.hideGeneration);
    return { version: 1, owner, hidden, hideGeneration, revision, binding: null };
  });
  return revision;
}
