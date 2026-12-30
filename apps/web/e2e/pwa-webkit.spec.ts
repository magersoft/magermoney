import type { Page } from '@playwright/test';
import { expect, test } from './fixtures/local';
import { STRANDED_INSTALL, workerProxy } from './support/worker-proxy';

/**
 * Whether a worker takes the page within this time. It is counted by the page's own turns:
 * a machine that stops for a minute stops the install too, and has not waited for it.
 */
const controlled = (page: Page, ms: number) =>
  page.evaluate(async (ms) => {
    const { serviceWorker } = navigator;
    for (let left = ms; !serviceWorker.controller && left > 0; left -= 100)
      await new Promise((resolve) => setTimeout(resolve, 100));
    return !!serviceWorker.controller;
  }, ms);
/** How far the install has come while no worker has taken the page. */
const firstInstall = (page: Page) =>
  page.evaluate(async () => {
    const registration = await navigator.serviceWorker.getRegistration();
    return {
      installing: registration?.installing?.state,
      later: [registration?.waiting, registration?.active].filter(Boolean).length,
      caches: (await caches.keys()).length,
    };
  });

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
 *
 * With no such file the gap is still there, and a busy machine now and then
 * leaves in it. Nothing in the page can mend that, so one is let off if it is
 * this very state and the next launch does mend it, but never all three: that
 * is what a worker of more than one file looks like.
 */
test('leaving the page while the worker starts does not strand its install', async ({
  browser,
  environment,
}) => {
  test.setTimeout(240_000);
  const rounds = [50, 150, 300];
  const stranded: number[] = [];
  for (const after of rounds) {
    const site = await workerProxy(environment.web, ({ own }) => {
      const wait = site.sent.worker + 600 - Date.now();
      if (own && wait > 0) return new Promise((resolve) => setTimeout(resolve, wait));
    });
    const context = await browser.newContext({ baseURL: site.origin });
    try {
      let page = await context.newPage();
      await page.goto('/sign-in', { waitUntil: 'commit' });
      await expect
        .poll(() => site.sent.worker, { intervals: [5], timeout: 15_000 })
        .toBeGreaterThan(0);
      await page.waitForTimeout(Math.max(0, site.sent.worker + after - Date.now()));
      await page.goto('/sign-in?next=/accounts', { waitUntil: 'commit' });

      if (!(await controlled(page, 20_000))) {
        stranded.push(after);
        // Anything else is not this fault: a refused install leaves no registration at all.
        expect(await firstInstall(page)).toEqual({ installing: 'installing', later: 0, caches: 0 });
        test.info().annotations.push({ type: STRANDED_INSTALL, description: `after ${after} ms` });
        // WebKit stops the worker ten seconds after the last window.
        await page.close();
        await new Promise((resolve) => setTimeout(resolve, 15_000));
        page = await context.newPage();
        await page.goto('/sign-in');
        expect(await controlled(page, 40_000)).toBe(true);
      }

      // The precache is whole: only the worker can answer now.
      site.stop();
      await page.goto('/accounts');
      await expect(page.getByRole('heading', { name: 'Вход' })).toBeVisible();
    } finally {
      await context.close();
      site.close();
    }
  }
  expect(stranded.length).toBeLessThan(rounds.length);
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

for (const stage of ['lookup', 'stream']) {
  test(`the first cache ${stage} of the page, scripts and styles can fail without a server`, async ({
    browser,
    environment,
  }) => {
    // Intercept the Cache API inside the actual worker. Leave installation alone.
    const fault = `
    let armed = false;
    const failed = new Set();
    self.addEventListener('fetch', e => {
      if(e.request.mode === 'navigate') armed = true;
    });
    for (const prototype of [CacheStorage.prototype, Cache.prototype]) {
      const match = prototype.match;
      prototype.match = async function (request, options) {
        const path = new URL(request.url || request, location.href).pathname;
        if (armed && /[.](html|js|css)$/.test(path) && !failed.has(path)) {
          failed.add(path);
          if ('${stage}' === 'stream') {
            const response = await match.call(this, request, options);
            return new Response(new ReadableStream({
              start(controller) {
                setTimeout(() => controller.error(new TypeError('Internal error')), 10);
              }
            }), {headers:response.headers});
          }
          throw new TypeError('Internal error');
        }
        return match.call(this, request, options);
      };
    }
    self.addEventListener('message', e => {
      if (e.data === 'faults')
        e.ports[0].postMessage([...new Set([...failed].map(path => path.split('.').pop()))].sort());
    });
  `;
    const site = await workerProxy(environment.web, undefined, fault);
    const context = await browser.newContext({ baseURL: site.origin });
    try {
      const page = await context.newPage();
      await page.goto('/sign-in');
      await expect.poll(() => controlled(page, 1000), { timeout: 20_000 }).toBe(true);
      site.stop();
      await page.goto('/');
      await expect(page.getByRole('heading', { name: 'Вход' })).toBeVisible();
      expect(
        await page.evaluate(
          () =>
            new Promise((resolve) => {
              const { port1, port2 } = new MessageChannel();
              port1.onmessage = (event) => resolve(event.data);
              navigator.serviceWorker.controller!.postMessage('faults', [port2]);
            }),
        ),
      ).toEqual(['css', 'html', 'js']);
    } finally {
      await context.close();
      site.close();
    }
  });
}

test('after both shell reads fail offline the recovery link reopens the requested address', async ({
  browser,
  environment,
}) => {
  const fault = `
    let left = 2;
    let armed = false;
    self.addEventListener('fetch', e => {
      if(e.request.mode === 'navigate') armed = true;
    });
    const match = Cache.prototype.match;
    Cache.prototype.match = async function (request, options) {
      if (armed && new URL(request.url || request, location.href).pathname === '/index.html' && left-- > 0)
        throw new TypeError('Internal error');
      return match.call(this, request, options);
    };
  `;
  const site = await workerProxy(environment.web, undefined, fault);
  const context = await browser.newContext({ baseURL: site.origin, locale: 'ru-RU' });
  try {
    const page = await context.newPage();
    await page.goto('/sign-in');
    await expect.poll(() => controlled(page, 1000), { timeout: 20_000 }).toBe(true);
    site.stop();
    const response = await page.goto('/accounts?from=test');
    expect(response?.status()).toBe(503);
    expect(response?.fromServiceWorker()).toBe(true);
    await expect(page.getByRole('heading')).toHaveText(
      /Приложение не открылось|The app didn’t open/,
    );
    const retried = page.waitForRequest((request) => request.isNavigationRequest());
    await page.getByRole('link', { name: /Повторить|Retry/ }).click();
    expect((await retried).url()).toBe(site.origin + '/accounts?from=test');
    await expect(page.getByRole('heading', { name: 'Вход' })).toBeVisible();
  } finally {
    await context.close();
    site.close();
  }
});

for (const delay of [2000, 4000, 'stalled'] as const) {
  test(`opening offline when the cache is slow (${delay})`, async ({ browser, environment }) => {
    // At 2 s delay every file. At 4 s isolate the document from the page's own clock.
    const fault = `
      let armed = false;
      self.addEventListener('fetch', e => {
        if (e.request.mode === 'navigate') armed = true;
      });
      const match = Cache.prototype.match;
      Cache.prototype.match = async function (request, options) {
        const path = new URL(request.url || request, location.href).pathname;
        if (armed && (path === '/index.html' || '${delay}' === '2000')) {
          if ('${delay}' === 'stalled') return new Promise(() => {});
          await new Promise(resolve => setTimeout(resolve, Number('${delay}')));
        }
        return match.call(this, request, options);
      };
    `;
    const site = await workerProxy(environment.web, undefined, fault);
    const context = await browser.newContext({ baseURL: site.origin });
    try {
      const page = await context.newPage();
      await page.goto('/sign-in');
      await expect.poll(() => controlled(page, 1000), { timeout: 20_000 }).toBe(true);
      site.stop();
      const response = await page.goto('/', { timeout: 13_000 });
      expect(response?.fromServiceWorker()).toBe(true);
      if (delay === 'stalled') {
        expect(response?.status()).toBe(503);
        await expect(page.getByRole('link', { name: /Повторить|Retry/ })).toBeVisible();
      } else {
        expect(response?.status()).toBe(200);
        await expect(page.getByRole('heading', { name: 'Вход' })).toBeVisible({ timeout: 10_000 });
      }
    } finally {
      await context.close();
      site.close();
    }
  });
}
