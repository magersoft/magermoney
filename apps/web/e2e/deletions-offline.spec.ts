import { expect, test } from './fixtures/local';

/**
 * A deletion made in the installed app opened without a connection: the question is a file
 * of its own, so it has to be on the device. In Chromium only: Playwright does not take a
 * WebKit page with a service worker offline.
 */
test('opened without a connection, the app asks what goes and deletes it once back', async ({
  page,
  person,
  context,
}) => {
  const { id } = await person.createAccount('Alpha');
  const entry = await person.api('POST', `/accounts/${id}/balances`, { amount: '200' });
  expect(entry.ok).toBe(true);
  const written = (await entry.json()) as { id: string };
  const balances = async () =>
    ((await (await person.api('GET', `/accounts/${id}/balances`)).json()) as unknown[]).length;
  const before = await balances();
  await page.goto('/sign-in');
  await person.openSession(page);
  await page.goto(`/accounts/${id}`);
  await expect(page.locator('button[data-testid^="balance-entry-"]').first()).toBeVisible();
  await page.evaluate(() => navigator.serviceWorker.ready.then(() => undefined));
  await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
  const stored = (id: string) =>
    page.evaluate(async (id) => {
      const db = await new Promise<IDBDatabase>((resolve) => {
        const request = indexedDB.open('keyval-store');
        request.onsuccess = () => resolve(request.result);
      });
      const read = db.transaction('keyval').objectStore('keyval').get('REACT_QUERY_OFFLINE_CACHE');
      db.close();
      return new Promise<boolean>((resolve) => {
        read.onsuccess = () => resolve(read.result?.includes(id) === true);
      });
    }, id);
  await expect.poll(() => stored(written.id)).toBe(true);
  await page.close();

  await context.setOffline(true);
  const next = await context.newPage();
  await next.goto(`/accounts/${id}`);
  await next.locator('button[data-testid^="balance-entry-"]').first().click();
  await next.getByTestId('balance-delete').click();
  await expect(next.getByTestId('delete-record')).toContainText('200');
  await next.getByTestId('balance-delete-confirm').click();
  await expect(next.getByTestId('balance-delete')).toHaveCount(0);
  expect(await balances()).toBe(before);

  await context.setOffline(false);
  await expect.poll(balances, { timeout: 20_000 }).toBe(before - 1);
  await expect(next.getByTestId('unsaved-notice')).toHaveCount(0);
});
