import { promisifyRequest } from 'idb-keyval';
import { withinQueueDeadline, type QueueWatchdog } from './tabs';

export class StorageTimeoutError extends Error {
  override name = 'StorageTimeoutError';
}

// Keep idb-keyval's original database and store, but never share a pending
// open. The retry in other-tabs must work even if this request never fires.
export function financialStorage<T>(
  mode: IDBTransactionMode,
  run: (store: IDBObjectStore) => T | PromiseLike<T>,
  watch?: QueueWatchdog,
): Promise<T> {
  if (!watch) return withinQueueDeadline((clock) => financialStorage(mode, run, clock));
  const request = indexedDB.open('keyval-store');
  request.onupgradeneeded = () => request.result.createObjectStore('keyval');
  let expired = false;
  let transaction: IDBTransaction | undefined;
  const deadline = new Promise<never>((_, reject) => {
    watch.onStall = () => {
      if (transaction && mode === 'readwrite') {
        // An unsuccessful abort leaves the outcome unknown. The watchdog
        // can retire the client, but we must not start a second read.
        try {
          transaction.abort();
        } catch {
          return;
        }
      }
      expired = true;
      reject(new StorageTimeoutError('Device storage timed out'));
    };
    watch.progress();
  });
  const operation = promisifyRequest<IDBDatabase>(request).then((db) => {
    try {
      if (expired) throw new Error('Late database connection');
      if (!watch.finalRead) watch.progress();
      transaction = db.transaction('keyval', mode);
      return run(transaction.objectStore('keyval'));
    } finally {
      // close waits for the current transaction, including update's put.
      db.close();
    }
  });
  return Promise.race([operation, deadline]).finally(() => {
    delete watch.onStall;
    watch.progress();
  });
}
