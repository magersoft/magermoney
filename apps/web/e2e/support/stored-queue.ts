import type { Page } from '@playwright/test';

/** Read the committed snapshot without returning the contents of any write. */
export async function queue(page: Page) {
  return page.evaluate(async () => {
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const open = indexedDB.open('keyval-store');
      open.onsuccess = () => resolve(open.result);
      open.onerror = () => reject(open.error);
    });
    try {
      const read = db.transaction('keyval').objectStore('keyval').get('REACT_QUERY_OFFLINE_CACHE');
      const raw = await new Promise<string | undefined>((resolve, reject) => {
        read.onsuccess = () => resolve(read.result);
        read.onerror = () => reject(read.error);
      });
      if (!raw) return null;
      const cache = JSON.parse(raw) as { buster: string; clientState: { mutations: unknown[] } };
      return { release: cache.buster, count: cache.clientState.mutations.length };
    } finally {
      db.close();
    }
  });
}
