import { expect, test } from './fixtures/local';
import { openWithMonths } from './support/sheet-months';

/**
 * Итоги from the device alone, a day after they were last open. In Chromium
 * only: Playwright does not take a WebKit page with a service worker offline.
 */
test('opened once, they open the next day without a connection and say from when they are', async ({
  page,
  person,
  context,
}) => {
  await openWithMonths(page, person, 1);
  await page.getByTestId('dash-since-link').click();
  await expect(page.getByTestId('results-so-far')).toContainText('$');
  await expect(page.getByTestId('results-stored')).toHaveCount(0);
  await page.evaluate(() => navigator.serviceWorker.ready.then(() => undefined));
  await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
  const stored = () =>
    page.evaluate(async () => {
      const db = await new Promise<IDBDatabase>((resolve) => {
        const request = indexedDB.open('keyval-store');
        request.onsuccess = () => resolve(request.result);
      });
      const read = db.transaction('keyval').objectStore('keyval').get('REACT_QUERY_OFFLINE_CACHE');
      db.close();
      return new Promise<boolean>((resolve) => {
        read.onsuccess = () => resolve(read.result?.includes('"snapshots"') === true);
      });
    });
  await expect.poll(stored).toBe(true);
  await page.close();

  await context.setOffline(true);
  const next = await context.newPage();
  await next.clock.setSystemTime(Date.now() + 24 * 60 * 60 * 1000);
  await next.goto('/goals?tab=results');
  await expect(next.getByTestId('results-so-far')).toContainText('$');
  /* The shell says it, once: the note of the screen itself is for a refusal. */
  await expect(next.getByTestId('connection')).toHaveText(
    /^Нет связи\. Данные на \d+ \S+, \d\d:\d\d$/,
  );
  await expect(next.getByTestId('results-stored')).toHaveCount(0);
  await next.getByTestId('results-open-month').click();
  await expect(next.getByTestId('month-change')).toBeVisible();
  await expect(next.getByTestId('connection')).toContainText('Нет связи');
});
