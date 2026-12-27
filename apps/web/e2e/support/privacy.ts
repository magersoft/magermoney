import type { Page } from '@playwright/test';

/** The choice reached the device. The page masks first and writes after, so its look does not tell. */
export const onDevice = (page: Page) =>
  page.evaluate(
    () =>
      new Promise<{ hidden: boolean; hides: number }>((resolve, reject) => {
        const request = indexedDB.open('magermoney-privacy');
        request.onerror = () => reject(request.error);
        request.onsuccess = () => {
          const db = request.result;
          const rows = db.transaction('owners').objectStore('owners').getAll();
          rows.onsuccess = () => {
            db.close();
            const [row] = rows.result as { hidden: boolean; hideGeneration: number }[];
            resolve({ hidden: !!row?.hidden, hides: row?.hideGeneration ?? 0 });
          };
        };
      }),
  );

export const hiddenOnDevice = async (page: Page) => (await onDevice(page)).hidden;
