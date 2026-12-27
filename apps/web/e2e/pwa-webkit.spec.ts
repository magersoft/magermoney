import { expect, test } from './fixtures/local';
import { workerProxy } from './support/worker-proxy';

test('opens the built PWA, signs in and reads an Account', async ({
  page,
  person,
  environment,
}) => {
  const account = await person.createAccount('PWA test account');

  await page.goto('/sign-in');
  await expect(page.getByRole('heading', { name: 'Вход' })).toBeVisible();

  const accounts = page.waitForResponse(
    (response) =>
      response.url() === environment.api + '/accounts' &&
      response.request().method() === 'GET' &&
      response.ok(),
  );
  await person.openSession(page);
  await page.goto('/accounts');
  await accounts;

  await expect(page.getByRole('link', { name: account.name })).toBeVisible();
  expect(new URL(page.url()).origin === environment.web).toBe(true);
  await expect.poll(() => page.evaluate(() => !!navigator.serviceWorker.controller)).toBe(true);
});

test('opens an address inside the app without a connection', async ({ browser, environment }) => {
  const site = await workerProxy(environment.web);
  const context = await browser.newContext({ baseURL: site.origin });
  try {
    const page = await context.newPage();
    await page.goto('/sign-in');
    await expect
      .poll(() => page.evaluate(() => !!navigator.serviceWorker.controller), { timeout: 20_000 })
      .toBe(true);
    site.stop();
    // Only the worker can answer now, and the precache has no `/accounts`.
    await page.goto('/accounts');
    await expect(page.getByRole('heading', { name: 'Вход' })).toBeVisible();
  } finally {
    await context.close();
    site.close();
  }
});

/**
 * WebKit sends `install` only after the page that registered the worker has
 * confirmed the registration. A page left between the download of `sw.js` and
 * that moment never confirms, and the install stays at its first step for as
 * long as the app has a window open (ADR 0021). Every file the worker loads
 * before `install` makes that gap one trip to the server longer, so here such
 * a trip lasts long enough for the page to leave during it every time.
 */
test('leaving the page while the worker starts does not strand its install', async ({
  browser,
  environment,
}) => {
  test.setTimeout(90_000);
  const site = await workerProxy(environment.web, ({ own }) => {
    const wait = site.sent.worker + 600 - Date.now();
    if (own && wait > 0) return new Promise((resolve) => setTimeout(resolve, wait));
  });

  try {
    for (const after of [50, 150, 300]) {
      site.sent.worker = 0;
      const context = await browser.newContext({ baseURL: site.origin });
      const page = await context.newPage();
      await page.goto('/sign-in', { waitUntil: 'commit' });
      await expect
        .poll(() => site.sent.worker, { intervals: [5], timeout: 15_000 })
        .toBeGreaterThan(0);
      await page.waitForTimeout(Math.max(0, site.sent.worker + after - Date.now()));
      await page.goto('/sign-in?next=/accounts', { waitUntil: 'commit' });
      await expect
        .poll(() => page.evaluate(() => !!navigator.serviceWorker.controller), { timeout: 20_000 })
        .toBe(true);
      await context.close();
    }
  } finally {
    site.close();
  }
});

test('a stranded install starts again on the next launch and keeps the unsent entry', async ({
  context,
  page,
  person,
  whileOffline,
}) => {
  test.setTimeout(120_000);
  const account = await person.createAccount('Stranded');
  const path = '/accounts/' + account.id;
  const rows = async () => (await (await person.api('GET', path + '/balances')).json()).length;
  const initial = await rows();

  // Register from a frame and take it away while the worker is starting. The
  // page keeps the frame's document, so WebKit loses the confirmation every time.
  // The script stays the same to the end: a changed one would heal by itself.
  await context.route('**/sw.js', async (route) => {
    const answer = await route.fetch();
    const wait = 'for (const start = Date.now(); Date.now() - start < 3000; );\n';
    await route.fulfill({ response: answer, body: wait + (await answer.text()) });
  });
  await page.goto('/icons/192.png');
  const script = context.waitForEvent('response', (response) => response.url().endsWith('/sw.js'));
  await page.evaluate(async () => {
    const frame = document.createElement('iframe');
    frame.src = '/icons/192.png';
    await new Promise((resolve) => {
      frame.onload = resolve;
      document.body.append(frame);
    });
    Object.assign(window, { frame, kept: frame.contentDocument });
    void frame.contentWindow!.navigator.serviceWorker.register('/sw.js');
  });
  await (await script).finished();
  await page.waitForTimeout(1000);
  await page.evaluate(() => (window as unknown as { frame: HTMLElement }).frame.remove());
  await page.waitForTimeout(5000);
  expect(
    await page.evaluate(async () => {
      const registration = await navigator.serviceWorker.getRegistration('/');
      return [registration?.installing?.state, (await caches.keys()).length];
    }),
  ).toEqual(['installing', 0]);

  await person.openSession(page);
  await page.goto(path);
  await page.getByTestId('account-record').click();
  const sheet = page.getByTestId('balance-form');
  await sheet.locator('[data-slot="quick-action-amount"] input').fill('17');
  const save = sheet.locator('[data-slot="quick-action-confirm"]');
  await expect(save).toBeEnabled();

  // The entry waits on the device while the last window closes. WebKit stops
  // the worker ten seconds later, and with it the job that nobody confirmed.
  await whileOffline(async () => {
    await expect.poll(() => page.evaluate(() => navigator.onLine)).toBe(false);
    await save.click();
    await expect(sheet).toBeHidden();
    await page.waitForTimeout(1500);
    await page.close();
  });
  expect(await rows()).toBe(initial);
  await new Promise((resolve) => setTimeout(resolve, 15_000));

  const next = await context.newPage();
  await next.goto(path);
  await next.evaluate(() => (document.documentElement.dataset.launch = 'same'));
  // The browser has moved past the dead install, so it is dropped and started again.
  await expect
    .poll(() => next.evaluate(() => !!navigator.serviceWorker.controller), { timeout: 40_000 })
    .toBe(true);
  await expect.poll(rows).toBe(initial + 1);
  await next.waitForTimeout(1500);
  await expect(next.locator('html')).toHaveAttribute('data-launch', 'same');
  expect(await rows()).toBe(initial + 1);
});
