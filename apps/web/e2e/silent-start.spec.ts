import type { Browser, Page } from '@playwright/test';
import { expect, test, type Person } from './fixtures/local';
import {
  chunksWith,
  closed,
  deviceLock,
  lockScreen,
  PIN,
  seen,
  setPin,
  watch,
} from './support/device-lock';
import { pageClock } from './support/page-clock';
import { firstFiles, silentServer, throughServer } from './support/silent-server';

/**
 * A start whose answers never come (TASK-154): a file of the app, the device's
 * storage, one after another. The person gets words and a button within the
 * limit of one start, a slow start still opens by itself, and nothing waits
 * twice for the answer that was lost.
 */

/** `LIMIT` of `index.html`, and what a loaded machine may add to the picture of it. */
const LIMIT = 10_000;
const SLACK = 2000;
const never = new Promise<void>(() => undefined);
const { entry, style, first } = firstFiles();
const note = (page: Page) => page.locator('#slow-start');
const reload = (page: Page) => page.getByRole('button', { name: 'Обновить страницу' });
/** Time on the page's own clock, which starts with the opening. */
const age = (page: Page) => page.evaluate(() => performance.now());

/**
 * One file of scenarios is one queue of one worker, and this one was the tail of
 * every run. They share nothing: each has its own person, server and context.
 */
test.describe.configure({ mode: 'parallel' });

/**
 * The wait up to its limit, passed on the page's clock (`pageClock`). Up to a second
 * before it nothing is said. One scenario sits through the real ten seconds instead:
 * «several steps that hang in turn».
 */
async function waitOut(page: Page, stuck: () => unknown = () => true) {
  await expect.poll(stuck, { timeout: 15_000 }).toBeTruthy();
  const early = await page.evaluate(async (limit) => {
    await window.passTime(limit - 1000 - performance.now());
    return performance.now() < limit && document.documentElement.dataset.start;
  }, LIMIT);
  expect(early || undefined).toBeUndefined();
  await page.evaluate((limit) => window.passTime(limit - performance.now()), LIMIT);
  await expect(reload(page).or(page.getByRole('button', { name: 'Reload' }))).toBeVisible();
  expect(await age(page)).toBeLessThan(LIMIT + SLACK);
}

interface Start {
  hold: Parameters<typeof silentServer>[1];
  run: (page: Page, server: Awaited<ReturnType<typeof silentServer>>) => Promise<void>;
  worker?: boolean;
  dark?: boolean;
  /** Its waits take as long as they take. */
  realTime?: boolean;
}
async function start(
  { browser, api, person }: { browser: Browser; api: string; person: Person },
  { hold, run, worker = false, dark = false, realTime = false }: Start,
) {
  let signedIn = false;
  const server = await silentServer(api, (path, nth) => (signedIn ? hold(path, nth) : undefined));
  const context = await browser.newContext({
    baseURL: server.origin,
    viewport: { width: 390, height: 844 },
    serviceWorkers: worker ? 'allow' : 'block',
    colorScheme: dark ? 'dark' : 'light',
  });
  try {
    await throughServer(context, api);
    const page = await context.newPage();
    if (!realTime) await pageClock(page);
    // Any page of the origin will do for the session, and this one starts nothing.
    await page.goto('/manifest.webmanifest');
    const session = await person.session();
    await page.evaluate(
      (session) => localStorage.setItem('sb-127-auth-token', JSON.stringify(session)),
      session,
    );
    signedIn = true;
    await run(page, server);
  } finally {
    await context.close();
    server.close();
  }
}

/** Without waiting for a load that will not end. */
const open = (page: Page, path: string) => page.goto(path, { waitUntil: 'commit' });

/** Safari's own Tab stops at fields only. With Option it stops at everything. */
const tab = (page: Page) =>
  page.context().browser()?.browserType().name() === 'webkit' ? 'Alt+Tab' : 'Tab';

for (const { what, file, path, screen } of [
  { what: 'the first script', file: entry, path: '/settings', screen: 'Настройки' },
  { what: 'the styles', file: style, path: '/settings', screen: 'Настройки' },
  {
    what: 'a screen’s module',
    file: '/assets/use-lock-status-',
    path: '/settings',
    screen: 'Настройки',
  },
  {
    what: 'the screen itself',
    file: '/assets/AccountsScreen-',
    path: '/accounts',
    screen: 'Счета',
  },
])
  test(`${what} lost on its way leaves a message and a button that helps`, async ({
    browser,
    person,
    environment,
  }) => {
    test.setTimeout(60_000);
    let lost = '';
    await start(
      { browser, person, api: environment.api },
      {
        hold: (asked) => {
          if (lost || !asked.startsWith(file)) return;
          lost = asked;
          return never;
        },
        run: async (page, server) => {
          await open(page, path);
          await waitOut(page, () => lost);
          expect(server.asked(lost)).toBe(1);
          await expect(page.getByRole('alert')).toContainText('дольше обычного');
          // Nobody pressed anything, so the page is the one that was opened.
          await page.waitForTimeout(1500);
          expect(server.asked(path)).toBe(1);

          for (let i = 0; i < 20; i++) {
            if (await reload(page).evaluate((el) => el === document.activeElement)) break;
            await page.keyboard.press(tab(page));
          }
          await expect(reload(page)).toBeFocused();
          await page.keyboard.press('Enter');
          await expect(page.getByRole('heading', { name: screen, level: 1 })).toBeVisible({
            timeout: 8000,
          });
          await expect(reload(page)).toHaveCount(0);
          // One press: asked for past the cache, and by the page that came of it.
          expect(server.asked(lost)).toBe(3);
          expect(server.asked(path)).toBe(3);
        },
      },
    );
  });

/**
 * An answer that did come and is no use. WebKit keeps such a module and does not
 * ask for it again on a plain reload, so the button has to.
 */
for (const { what, how, file, path, screen } of [
  { what: 'the first script', how: 'refused', file: entry, path: '/settings', screen: 'Настройки' },
  {
    what: 'a screen’s module',
    how: 'empty',
    file: '/assets/use-lock-status-',
    path: '/settings',
    screen: 'Настройки',
  },
  ...(['refused', 'cut', 'empty'] as const).map((how) => ({
    what: 'the screen itself',
    how,
    file: '/assets/AccountsScreen-',
    path: '/accounts',
    screen: 'Счета',
  })),
] as const)
  test(`${what} that came ${how} is asked for again by the button`, async ({
    browser,
    person,
    environment,
  }) => {
    test.setTimeout(60_000);
    let broken = true;
    await start(
      { browser, person, api: environment.api },
      {
        hold: (asked) => (broken && asked.startsWith(file) ? how : undefined),
        run: async (page) => {
          await open(page, path);
          await expect(reload(page)).toBeVisible({ timeout: LIMIT + SLACK });
          // Nobody waits for a first script that was refused.
          if (file === entry) {
            expect(await age(page)).toBeLessThan(LIMIT / 2);
            await expect(page.getByRole('alert')).toContainText('не открылось');
          }
          broken = false;
          await reload(page).click();
          await expect(page.getByRole('heading', { name: screen, level: 1 })).toBeVisible();
          await expect(reload(page)).toHaveCount(0);
        },
      },
    );
  });

/** How many times the page was built anew. */
const pages = (page: Page) => {
  let count = 0;
  page.on('domcontentloaded', () => count++);
  return () => count;
};

for (const { what, file, path, screen } of [
  { what: 'the page’s own', file: entry, path: '/settings', screen: 'Настройки' },
  { what: 'a screen’s', file: '/assets/AccountsScreen-', path: '/accounts', screen: 'Счета' },
])
  test(`${what} button does not leave for a server that is not there`, async ({
    browser,
    person,
    environment,
  }) => {
    test.setTimeout(60_000);
    let broken = true;
    await start(
      { browser, person, api: environment.api },
      {
        hold: (asked) => (broken && asked.startsWith(file) ? 'refused' : undefined),
        run: async (page) => {
          await open(page, path);
          await expect(reload(page)).toBeVisible({ timeout: LIMIT + SLACK });
          const built = pages(page);
          await page.context().setOffline(true);
          await reload(page).click();
          await expect(page.getByRole('alert')).toContainText('Сервер не отвечает');
          await page.waitForTimeout(1500);
          expect(built()).toBe(0);
          await expect(reload(page)).toBeVisible();

          await page.context().setOffline(false);
          broken = false;
          await reload(page).click();
          await expect(page.getByRole('heading', { name: screen, level: 1 })).toBeVisible();
          expect(built()).toBe(1);
        },
      },
    );
  });

test('under the worker one press is one new page, without a network too', async ({
  browser,
  person,
  environment,
}) => {
  test.setTimeout(90_000);
  let gone = false;
  let down = false;
  await start(
    { browser, person, api: environment.api },
    {
      worker: true,
      hold: (asked) =>
        down || (gone && asked.startsWith('/assets/AccountsScreen-')) ? 'cut' : undefined,
      run: async (page) => {
        await open(page, '/settings');
        await expect
          .poll(() => page.evaluate(() => !!navigator.serviceWorker.controller), {
            timeout: 30_000,
          })
          .toBe(true);
        // The device has lost one file of its copy, and the server refuses it.
        gone = await page.evaluate(async () => {
          let lost = false;
          for (const name of await caches.keys()) {
            const cache = await caches.open(name);
            for (const request of await cache.keys())
              if (request.url.includes('/assets/AccountsScreen-'))
                lost = await cache.delete(request);
          }
          return lost;
        });
        expect(gone).toBe(true);
        await page.goto('about:blank');
        await open(page, '/accounts');
        await expect(reload(page)).toBeVisible({ timeout: LIMIT + SLACK });
        const built = pages(page);
        // WebKit's own offline mode here refuses what the worker answers too.
        down = true;
        await reload(page).click();
        await expect.poll(built).toBe(1);
        await expect(reload(page)).toBeVisible({ timeout: LIMIT + SLACK });
        await page.waitForTimeout(1500);
        expect(built()).toBe(1);

        down = gone = false;
        await reload(page).click();
        await expect(page.getByRole('heading', { name: 'Счета', level: 1 })).toBeVisible();
        expect(built()).toBe(2);
      },
    },
  );
});

/** What is open already has nothing to do with how long the next screen takes. */
for (const at of ['/sign-in', '/settings'])
  test(`a screen opened after a while on ${at} is not called slow at once`, async ({
    browser,
    person,
    environment,
  }) => {
    test.setTimeout(60_000);
    // Without a record of their own, a person is met by the first run instead of Home.
    await person.createAccount('Seen before');
    await start(
      { browser, person, api: environment.api },
      {
        hold: (asked) =>
          /AccountsScreen-|DashboardPage-/.test(asked)
            ? new Promise((resolve) => setTimeout(resolve, 2500))
            : undefined,
        run: async (page) => {
          const key = 'sb-127-auth-token';
          const session = await page.evaluate((key) => localStorage.getItem(key)!, key);
          if (at === '/sign-in') await page.evaluate((key) => localStorage.removeItem(key), key);
          await open(page, at);
          await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
          await page.evaluate((ms) => window.passTime(ms), LIMIT + 1000);
          if (at === '/settings') await page.locator('a[href="/accounts"]:visible').first().click();
          else {
            // Signed in from another window, as a link in a letter does.
            const other = await page.context().newPage();
            await other.goto('/manifest.webmanifest');
            await other.evaluate(
              ([key, session]) => {
                localStorage.setItem(key!, session!);
                new BroadcastChannel(key!).postMessage({
                  event: 'SIGNED_IN',
                  session: JSON.parse(session!),
                });
              },
              [key, session],
            );
            await other.close();
          }
          await expect(page.getByText('Загружаем экран')).toBeAttached();
          await expect(reload(page)).toHaveCount(0);
          await page.waitForTimeout(1000);
          await expect(reload(page)).toHaveCount(0);
          await expect(page.getByText('Загружаем экран')).toHaveCount(0);
          await expect(page.getByRole('heading', { level: 1 }).first()).toBeAttached();
        },
      },
    );
  });

for (const { what, file, path, screen } of [
  { what: 'styles', file: style, path: '/settings', screen: 'Настройки' },
  { what: 'a screen', file: '/assets/AccountsScreen-', path: '/accounts', screen: 'Счета' },
])
  test(`${what} slower than the limit still open the app by themselves`, async ({
    browser,
    person,
    environment,
  }) => {
    test.setTimeout(60_000);
    let release!: () => void;
    const late = new Promise<void>((resolve) => (release = resolve));
    let lost = '';
    await start(
      { browser, person, api: environment.api },
      {
        hold: (asked) => {
          if (!asked.startsWith(file)) return;
          lost = asked;
          return late;
        },
        run: async (page, server) => {
          await open(page, path);
          await waitOut(page, () => lost);
          release();
          await expect(page.getByRole('heading', { name: screen, level: 1 })).toBeVisible();
          await expect(reload(page)).toHaveCount(0);
          await expect(note(page)).toHaveCount(0);
          expect(server.asked(lost)).toBe(1);
          expect(server.asked(path)).toBe(1);
        },
      },
    );
  });

test('several steps that hang in turn share one limit', async ({
  browser,
  person,
  environment,
}) => {
  test.setTimeout(60_000);
  await start(
    { browser, person, api: environment.api },
    {
      realTime: true,
      // Each answer of the storage is just quick enough for its own clock to start again,
      // and the screen's file is lost after them.
      hold: (asked) => (asked.startsWith('/assets/use-lock-status-') ? never : undefined),
      run: async (page) => {
        await page.addInitScript(() => {
          const query = navigator.locks.query.bind(navigator.locks);
          navigator.locks.query = () =>
            new Promise((resolve) => setTimeout(() => resolve(query()), 4500));
          Object.defineProperty(window, 'indexedDB', { value: indexedDB });
          const open = indexedDB.open.bind(indexedDB);
          indexedDB.open = (name, version) => {
            const request = open(name, version);
            const hold = (event: Event) => {
              event.stopImmediatePropagation();
              request.removeEventListener('success', hold);
              setTimeout(() => request.dispatchEvent(new Event('success')), 1800);
            };
            request.addEventListener('success', hold);
            return request;
          };
        });
        await open(page, '/settings');
        await expect(reload(page)).toBeVisible({ timeout: LIMIT + SLACK });
        expect(await age(page)).toBeLessThan(LIMIT + SLACK);
      },
    },
  );
});

test('the message is in English and in the dark theme when the device remembers them', async ({
  browser,
  person,
  environment,
}) => {
  test.setTimeout(60_000);
  await start(
    { browser, person, api: environment.api },
    {
      hold: (asked) => (asked === entry ? never : undefined),
      run: async (page) => {
        await page.evaluate(() => {
          localStorage.setItem('locale', 'en');
          localStorage.setItem('theme', 'dark');
        });
        await open(page, '/settings');
        await waitOut(page);
        await expect(page.getByRole('button', { name: 'Reload' })).toBeVisible();
        await expect(reload(page)).toHaveCount(0);
        await expect(page.locator('html')).toHaveAttribute('lang', 'en');
        await expect(page.getByRole('alert')).toContainText('longer than usual');
        const [paper, ink] = await note(page).evaluate((el) => {
          const { backgroundColor, color } = getComputedStyle(el);
          const canvas = document.createElement('canvas').getContext('2d')!;
          return [backgroundColor, color].map((paint) => {
            canvas.fillStyle = paint;
            canvas.fillRect(0, 0, 1, 1);
            return canvas.getImageData(0, 0, 1, 1).data[1]!;
          });
        });
        expect(paper).toBeLessThan(60);
        expect(ink).toBeGreaterThan(200);
      },
    },
  );
});

test('behind the lock a lost file is told of over the closed screen, and nothing else is', async ({
  browser,
  person,
  environment,
}) => {
  test.setTimeout(90_000);
  const account = await person.createAccount('Vault of the silent start');
  let lose = false;
  let lost = false;
  const [pin] = chunksWith('PBKDF2');
  await start(
    { browser, person, api: environment.api },
    {
      hold: (asked) => {
        if (!lose || lost || asked !== pin) return;
        lost = true;
        return never;
      },
      run: async (page) => {
        await open(page, '/accounts/' + account.id);
        await expect(page.getByTestId('account-record')).toBeVisible();
        await setPin(page);
        await watch(page, [account.name, '734']);
        lose = true;
        await open(page, '/accounts/' + account.id);
        await closed(page);
        await waitOut(page, () => lost);
        await expect(lockScreen(page).getByRole('status')).toContainText('загружается');
        expect(await seen(page)).toEqual([]);

        const next = page.waitForEvent('domcontentloaded');
        await reload(page).click();
        await next;
        await closed(page);
        await expect.poll(() => deviceLock(page, 'unlock', PIN)).toBe('ok');
        await expect(page.getByTestId('account-record')).toBeVisible();
      },
    },
  );
});

for (const { what, lost, sent } of [
  { what: 'the first script', lost: (asked: string) => asked === entry, sent: 0 },
  // By then the queue is already going out, with nothing on the screen but the message.
  {
    what: 'a screen’s module',
    lost: (asked: string) => asked.startsWith('/assets/use-lock-status-'),
    sent: 1,
  },
  // More files than a browser keeps connections for, and the answer to the write itself.
  {
    what: 'everything after the first files',
    lost: (asked: string) =>
      asked.endsWith('/balances') || (asked.startsWith('/assets/') && !first.includes(asked)),
  },
])
  test(`an unsent write outlives ${what} lost on its way and goes out once`, async ({
    browser,
    person,
    environment,
  }) => {
    test.setTimeout(90_000);
    // Opened long before: the clock of the page runs ahead of the server's in here.
    const yesterday = new Date(Date.now() - 86_400_000).toISOString();
    const account = await person.createAccount('Silent queue', yesterday);
    const balances = `/accounts/${account.id}/balances`;
    const rows = async () => (await (await person.api('GET', balances)).json()).length as number;
    const initial = await rows();
    let lose = false;
    await start(
      { browser, person, api: environment.api },
      {
        hold: (asked) => (lose && lost(asked) ? never : undefined),
        run: async (page) => {
          const context = page.context();
          await open(page, '/accounts/' + account.id);
          await page.getByTestId('account-record').click();
          const sheet = page.getByTestId('balance-form');
          await sheet.locator('[data-slot="quick-action-amount"] input').fill('17');
          await context.setOffline(true);
          await expect.poll(() => page.evaluate(() => navigator.onLine)).toBe(false);
          await sheet.locator('[data-slot="quick-action-confirm"]').click();
          await expect(sheet).toBeHidden();
          await expect
            .poll(() =>
              page.evaluate(
                () =>
                  new Promise<number>((resolve) => {
                    const request = indexedDB.open('keyval-store');
                    request.onsuccess = () => {
                      const read = request.result
                        .transaction('keyval')
                        .objectStore('keyval')
                        .get('REACT_QUERY_OFFLINE_CACHE');
                      read.onsuccess = () => {
                        request.result.close();
                        resolve(JSON.parse(read.result).clientState.mutations.length);
                      };
                    };
                  }),
              ),
            )
            .toBe(1);
          await page.goto('about:blank');
          await context.setOffline(false);

          // A row can already be visible to the test when the page has yet to
          // hear the answer or commit the shorter queue to IndexedDB (ADR 0007).
          const keys = new Set<string>();
          const bodies = new Set<string>();
          const loss = sent === 0 ? 'entry' : sent === 1 ? 'module' : 'remaining';
          let posts = 0;
          const summary = () => `${loss}, POSTs ${posts}, keys ${keys.size}, bodies ${bodies.size}`;
          const replay = { type: 'balance-replay', description: summary() };
          test.info().annotations.push(replay);
          page.on('request', (request) => {
            if (request.method() !== 'POST' || !request.url().endsWith(balances)) return;
            posts++;
            keys.add(request.headers()['idempotency-key']?.trim() ?? '');
            // How long ago it was made is another number at every try, and no part of the record.
            const typed = { ...(request.postDataJSON() as Record<string, unknown> | null) };
            delete typed.written;
            bodies.add(JSON.stringify(typed));
            replay.description = summary();
          });
          lose = true;
          await open(page, '/settings');
          await waitOut(page);
          if (sent !== undefined) await expect.poll(rows).toBe(initial + sent);
          // Pressed while the server is still silent, and again once it answers.
          await reload(page).click();
          // The new page: its clock and its wait start over.
          await page.waitForFunction(
            (limit) => performance.now() < limit && !document.documentElement.dataset.start,
            LIMIT,
          );
          await waitOut(page);
          lose = false;
          await reload(page).click();
          await expect(page.getByRole('heading', { name: 'Настройки', level: 1 })).toBeVisible({
            timeout: LIMIT,
          });
          await expect.poll(rows).toBe(initial + 1);
          await page.reload();
          await expect(page.getByRole('heading', { name: 'Настройки', level: 1 })).toBeVisible();
          await page.waitForTimeout(1500);
          expect(await rows()).toBe(initial + 1);
          expect(posts, summary()).toBeGreaterThan(0);
          expect(keys.size, summary()).toBe(1);
          expect(keys.has(''), summary()).toBe(false);
          expect(bodies.size, summary()).toBe(1);
          expect(bodies.has('{}'), summary()).toBe(false);
        },
      },
    );
  });

test('with its files on the device the app opens from a silent server as before', async ({
  browser,
  person,
  environment,
}) => {
  test.setTimeout(60_000);
  let silent = false;
  await start(
    { browser, person, api: environment.api },
    {
      worker: true,
      hold: () => (silent ? never : undefined),
      run: async (page) => {
        await open(page, '/settings');
        await expect
          .poll(() => page.evaluate(() => !!navigator.serviceWorker.controller), {
            timeout: 30_000,
          })
          .toBe(true);
        silent = true;
        await page.goto('about:blank');
        await open(page, '/accounts');
        await expect(page.getByRole('heading', { name: 'Счета', level: 1 })).toBeVisible();
        await expect(note(page)).toHaveCount(0);
      },
    },
  );
});
