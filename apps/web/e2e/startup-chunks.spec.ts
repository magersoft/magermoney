import { pageClock } from './support/page-clock';
import { readdirSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test } from './fixtures/local';
import { storageState } from './support/demo-user';
import { silentServer, throughServer } from './support/silent-server';
import { previewDirectory } from './support/environment';

test('a sign-in install carries every script and opens the first sheets and tabs offline', async ({
  page,
  person,
  environment,
  browserName,
}) => {
  test.setTimeout(60_000);
  const account = await person.createAccount('First');
  const server = await silentServer(environment.api, () => undefined);
  try {
    await throughServer(page.context(), environment.api);
    await page.goto(server.origin + '/sign-in');
    await expect
      .poll(() => page.evaluate(() => !!navigator.serviceWorker.controller), { timeout: 20000 })
      .toBe(true);
    // Compare to the output, independently of the worker's glob or manifest.
    const files = readdirSync(join(import.meta.dirname, '..', previewDirectory(), 'assets')).filter(
      (name) => name.endsWith('.js'),
    );
    expect(files.length).toBeGreaterThan(1);
    const cached = await page.evaluate(async () => {
      const paths: string[] = [];
      for (const key of await caches.keys()) {
        const cache = await caches.open(key);
        for (const request of await cache.keys()) paths.push(new URL(request.url).pathname);
      }
      return paths;
    });
    expect(files.filter((file) => !cached.includes('/assets/' + file))).toEqual([]);
    await page.evaluate(
      ({ name, value }) => localStorage.setItem(name, value),
      storageState(await person.session()).origins[0]!.localStorage[0]!,
    );
    await page.goto(server.origin + '/');
    await expect(page.getByTestId('capital-total')).toBeVisible();
    // The total can be drawn one batch before its reads are saved.
    await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
    await expect
      .poll(() =>
        page.evaluate(async (id) => {
          const db = await new Promise<IDBDatabase>((resolve, reject) => {
            const open = indexedDB.open('keyval-store');
            open.onsuccess = () => resolve(open.result);
            open.onerror = () => reject(open.error);
          });
          const read = db
            .transaction('keyval')
            .objectStore('keyval')
            .get('REACT_QUERY_OFFLINE_CACHE');
          db.close();
          return new Promise<boolean>((resolve, reject) => {
            read.onsuccess = () =>
              resolve(!!read.result?.includes(id) && read.result.includes('"snapshots"'));
            read.onerror = () => reject(read.error);
          });
        }, account.id),
      )
      .toBe(true);
    await page.goto('about:blank');
  } finally {
    // Drop both static files and the API. WebKit's offline emulation also
    // disconnects the worker, so only Chromium uses that extra check.
    server.close();
  }
  if (browserName === 'chromium') await page.context().setOffline(true);
  await page.goto(server.origin + '/');
  await expect(page.getByTestId('capital-total')).toBeVisible();
  await page.getByTestId('quick-add').click();
  await expect(page.getByTestId('balance-form')).toBeVisible();
  for (const kind of ['transfer', 'inflow', 'expense']) {
    await page.getByTestId('segment-' + kind).click();
    await expect(page.getByTestId(kind + '-form')).toBeVisible();
  }
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('expense-form')).toBeHidden();
  for (const [tab, screen] of [
    ['accounts', 'accounts-list'],
    ['plan', 'plan-tabs'],
    ['goals', 'savings-tabs'],
    ['home', 'capital-total'],
  ] as const) {
    await page.getByTestId('tab-' + tab).click();
    await expect(page.getByTestId(screen)).toBeVisible();
  }
});

test.describe('before the first installation', () => {
  test.use({ serviceWorkers: 'block' });

  test('a failed warmup leaves the tap usable and a silent sheet can be opened again', async ({
    page,
    person,
    environment,
  }) => {
    await person.createAccount('First');
    let transfer: string | null = null;
    const server = await silentServer(environment.api, (path, nth) => {
      if (path.startsWith('/assets/SavingsPage-') && nth === 1) return 'refused';
      if (path === transfer && nth === 1) return new Promise<void>(() => {});
    });
    try {
      await pageClock(page);
      await throughServer(page.context(), environment.api);
      await page.goto(server.origin + '/manifest.webmanifest');
      await page.evaluate(
        ({ name, value }) => localStorage.setItem(name, value),
        storageState(await person.session()).origins[0]!.localStorage[0]!,
      );
      const missed = page.waitForResponse(
        (response) => response.url().includes('/assets/SavingsPage-') && response.status() === 500,
      );
      await page.goto(server.origin + '/');
      await expect(page.getByTestId('capital-total')).toBeVisible();
      await missed;
      await page.getByTestId('tab-goals').click();
      await expect(page.getByTestId('savings-tabs')).toBeVisible();
      transfer = await page.locator('meta[name="sheet-TransferSheet"]').getAttribute('content');
      expect(transfer).toBeTruthy();
      await page.getByTestId('quick-add').click();
      const amount = page.locator('[data-slot="quick-action-amount"] input:visible');
      await amount.fill('55');
      await page.getByTestId('segment-transfer').click();
      await expect(page.getByTestId('sheet-fallback')).toBeVisible();
      await page.evaluate(() => window.passTime(10000));
      await page.getByTestId('route-reload').click();
      await expect(page.getByTestId('confirm-reload')).toBeVisible();
      await page.getByTestId('return-to-draft').click();
      await expect(amount).toHaveValue('55');
      await page.getByTestId('segment-transfer').click();
      await expect(page.getByTestId('transfer-form')).toBeVisible();
      expect(server.asked(transfer!)).toBe(2);
    } finally {
      server.close();
    }
  });
});
