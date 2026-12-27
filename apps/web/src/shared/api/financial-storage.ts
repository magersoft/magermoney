import { promisifyRequest, type UseStore } from 'idb-keyval';

// Keep idb-keyval's original database and store, but never share a pending
// open. The retry in other-tabs must work even if this request never fires.
const WAIT_MS = 2000;

export const financialStorage: UseStore = async (mode, run) => {
  const request = indexedDB.open('keyval-store');
  request.onupgradeneeded = () => request.result.createObjectStore('keyval');
  let expired = false;
  let transaction: IDBTransaction | undefined;
  let timer: ReturnType<typeof setTimeout>;
  const deadline = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      if (transaction && mode === 'readwrite') {
        // Never report a failed claim while it could still commit. Once
        // committing, abort throws and we must wait for the real outcome.
        try {
          transaction.abort();
        } catch {
          return;
        }
      }
      expired = true;
      reject(new Error('Device storage timed out'));
    }, WAIT_MS);
  });
  const operation = promisifyRequest<IDBDatabase>(request).then((db) => {
    try {
      if (expired) throw new Error('Late database connection');
      transaction = db.transaction('keyval', mode);
      return run(transaction.objectStore('keyval'));
    } finally {
      // close waits for the current transaction, including update's put.
      db.close();
    }
  });
  return Promise.race([operation, deadline]).finally(() => clearTimeout(timer));
};
