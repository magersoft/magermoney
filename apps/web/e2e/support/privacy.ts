import type { Page } from '@playwright/test';

/** The choice reached the device. The page masks first and writes after, so its look does not tell. */
export const hiddenOnDevice = (page: Page) =>
  page.evaluate(
    () =>
      new Promise<boolean>((resolve, reject) => {
        const request = indexedDB.open('magermoney-privacy');
        request.onerror = () => reject(request.error);
        request.onsuccess = () => {
          const db = request.result;
          const rows = db.transaction('owners').objectStore('owners').getAll();
          rows.onsuccess = () => {
            db.close();
            resolve(rows.result.some((row: { hidden: boolean }) => row.hidden));
          };
        };
      }),
  );
