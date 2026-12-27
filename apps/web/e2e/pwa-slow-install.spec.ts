import { expect, test } from './fixtures/local';
import { workerProxy } from './support/worker-proxy';

/**
 * The first install waits for its last file longer than a launch would care to.
 * It is alive, so nothing a second launch does may cost the person the version
 * that comes out of it (ADR 0021).
 */
for (const launch of ['reloaded', 'opened twice'] as const) {
  test(`a slow first install survives the app being ${launch}`, async ({
    browser,
    environment,
  }) => {
    test.setTimeout(90_000);
    const script = await (await fetch(environment.web + '/sw.js')).text();
    const last = [...script.matchAll(/"url":"([^"]+)"/g)].at(-1)?.[1];
    expect(last, 'the built worker lists its files').toBeTruthy();
    let asked = false;
    let release!: () => void;
    const released = new Promise<void>((resolve) => (release = resolve));
    const site = await workerProxy(environment.web, ({ path, own }) => {
      if (!own || path.split('?')[0] !== '/' + last) return;
      asked = true;
      return released;
    });
    const context = await browser.newContext({ baseURL: site.origin });
    try {
      const page = await context.newPage();
      await page.goto('/sign-in');
      await expect.poll(() => asked, { timeout: 30_000 }).toBe(true);

      const second = launch === 'reloaded' ? page : await context.newPage();
      await second.goto('/sign-in');
      await second.waitForTimeout(12_000);
      if (second !== page) await second.close();
      // The connection goes with the last file: only this install can open the app.
      site.stop();
      release();
      await expect
        .poll(() => page.evaluate(() => !!navigator.serviceWorker.controller), { timeout: 20_000 })
        .toBe(true);
      await page.waitForTimeout(2000);
      expect(
        await page.evaluate(
          async () => (await navigator.serviceWorker.getRegistration())?.active?.state,
        ),
      ).toBe('activated');
      await page.goto('/accounts');
      await expect(page.getByRole('heading', { name: 'Вход' })).toBeVisible();
    } finally {
      release();
      await context.close();
      site.close();
    }
  });
}
