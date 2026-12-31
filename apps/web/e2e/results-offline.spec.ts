import { expect, test } from './fixtures/local';
import { openWithMonths } from './support/sheet-months';

test.use({ timezoneId: 'UTC' });

/**
 * Итоги from the device alone, a day after they were last open. In Chromium
 * only: Playwright does not take a WebKit page with a service worker offline.
 */
for (const [saved, reopened, expected] of [
  ['2026-12-30', '2026-12-31', '30 декабря'],
  ['2026-12-31', '2027-01-01', '31 декабря 2026'],
] as const) {
  test(`opened on ${saved}, they open offline the next day and say from when they are`, async ({
    page,
    person,
    context,
  }) => {
    const at = new Date(`${saved}T23:50:00Z`);
    await page.clock.setFixedTime(at);
    await openWithMonths(page, person, 1, ['USD'], at);
    await page.getByTestId('dash-results').click();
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
        const read = db
          .transaction('keyval')
          .objectStore('keyval')
          .get('REACT_QUERY_OFFLINE_CACHE');
        db.close();
        return new Promise<boolean>((resolve) => {
          read.onsuccess = () => resolve(read.result?.includes('"snapshots"') === true);
        });
      });
    await expect.poll(stored).toBe(true);
    await page.close();

    await context.setOffline(true);
    const next = await context.newPage();
    await next.clock.setFixedTime(new Date(`${reopened}T23:50:00Z`));
    await next.goto('/goals?tab=results');
    await expect(next.getByTestId('results-so-far')).toContainText('$');
    /* The shell says it, once: the note of the screen itself is for a refusal. */
    await expect(next.getByTestId('connection')).toHaveText(
      `Нет связи. Данные на ${expected}, 23:50`,
    );
    await expect(next.getByTestId('results-stored')).toHaveCount(0);
    await next.getByTestId('results-open-month').click();
    await expect(next.getByTestId('month-change')).toBeVisible();
    await expect(next.getByTestId('connection')).toContainText('Нет связи');
  });
}
