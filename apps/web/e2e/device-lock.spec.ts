import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Page } from '@playwright/test';
import { expect, test } from './fixtures/local';
import { watchContext } from './support/browser-death';
import { client, createTrackedLocalUser, signIn, storageState } from './support/demo-user';
import {
  chunksWith,
  closed,
  deviceLock,
  forget,
  lockScreen,
  PIN,
  seen,
  serveBuild,
  setPin,
  watch,
  type Watched,
} from './support/device-lock';
import { hiddenOnDevice } from './support/privacy';
import { slowFrames } from './support/slow-frames';

/**
 * The closed screen in the built PWA (ADR 0024), in Chromium and WebKit. The PIN
 * is real: PBKDF2, IndexedDB and the module people get. The checks ask that
 * module itself; its buttons are in `device-lock-controls.spec.ts`.
 */

/** The opening balance of the fixture's account. */
const AMOUNT = '734';

const draft = (page: Page) => page.locator('[data-slot="quick-action-amount"] input');

/** Tells the page it was hidden or shown, and what is in it before anything can be drawn. */
const turn = (page: Page, state: 'hidden' | 'visible') =>
  page.evaluate(async (state) => {
    const { seen, look } = window as unknown as Watched;
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => state });
    document.dispatchEvent(new Event('visibilitychange'));
    // Microtasks only: no frame fits between these.
    for (let i = 0; i < 10; i++) await null;
    if (state === 'hidden') seen.clear();
    look();
    return [...seen].sort();
  }, state);

test('a cold start and a reload show nothing of the account before the PIN', async ({
  page,
  person,
}) => {
  const account = await person.createAccount('Locked account');
  await watch(page, [account.name, AMOUNT, person.email, 'Записать']);
  await page.goto('/sign-in');
  await person.openSession(page);
  const paths = [`/accounts/${account.id}`, '/', '/settings'];

  // The watcher does notice what each screen holds, or its silence later proves nothing.
  for (const path of paths) {
    await page.goto(path);
    // A quiet network does not mean the screen has reached the document.
    await expect.poll(() => seen(page)).toEqual(expect.arrayContaining(['shell', 'text', 'title']));
  }
  await page.goto(paths[0]!);
  await expect(page.locator('canvas')).toBeAttached();
  expect(await seen(page)).toEqual(expect.arrayContaining(['canvas', 'record']));

  await setPin(page);
  await closed(page);

  for (const path of paths) {
    await page.goto(path);
    await closed(page);
    await page.waitForLoadState('networkidle');
    expect(await seen(page), path).toEqual([]);
    expect(await deviceLock(page, 'unlock', '000000')).toBe('wrong');
    expect(await seen(page), path).toEqual([]);
    expect(await deviceLock(page, 'unlock', PIN)).toBe('ok');
    await expect(lockScreen(page)).toHaveCount(0);
    expect(new URL(page.url()).pathname).toBe(path);
    await expect(page.getByRole('navigation').first()).toBeVisible();
  }
  await page.reload();
  await closed(page);
  expect(await seen(page)).toEqual([]);
});

test('leaving the page closes it before a frame, and the draft waits behind the lock', async ({
  page,
  person,
  otherTab,
}) => {
  const account = await person.createAccount('Draft account');
  await watch(page, [account.name, AMOUNT, person.email, 'Записать']);
  await page.goto('/sign-in');
  await person.openSession(page);
  await page.goto(`/accounts/${account.id}`);
  await setPin(page);
  await closed(page);
  expect(await deviceLock(page, 'unlock', PIN)).toBe('ok');

  await page.getByTestId('account-record').click();
  await draft(page).fill('55');
  await expect(draft(page)).toBeFocused();

  // A short absence: the page comes back by itself, after the device has confirmed the lock.
  expect(await turn(page, 'hidden')).toEqual([]);
  await turn(page, 'visible');
  await expect(draft(page)).toHaveValue('55');
  await expect(draft(page)).toBeFocused();

  // The back-forward cache takes the page the same way.
  expect(
    await page.evaluate(async () => {
      const { seen, look } = window as unknown as Watched;
      window.dispatchEvent(new PageTransitionEvent('pagehide', { persisted: true }));
      for (let i = 0; i < 10; i++) await null;
      seen.clear();
      look();
      return [...seen];
    }),
  ).toEqual([]);
  await page.evaluate(() =>
    window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true })),
  );
  await expect(draft(page)).toHaveValue('55');

  // Locked by hand in another window: this one closes too, each opens for itself.
  const other = await otherTab('/accounts');
  await closed(other);
  expect(await deviceLock(other, 'unlock', PIN)).toBe('ok');
  await expect(draft(page)).toHaveValue('55');
  expect(await deviceLock(other, 'lockNow')).toBe('ok');
  await closed(page);
  await closed(other);
  await forget(page);
  expect(await seen(page)).toEqual([]);
  await page.keyboard.press('Escape');
  await lockScreen(page).click({ position: { x: 20, y: 400 } });
  expect(await deviceLock(page, 'unlock', PIN)).toBe('ok');
  await expect(draft(page)).toHaveValue('55');
  await expect(draft(page)).toBeFocused();
  await closed(other);
});

test('the clock closes it on the very minute, and a tab that slept through a lock wakes up closed', async ({
  page,
  person,
  otherTab,
  whileOffline,
}) => {
  const account = await person.createAccount('Sleepy account');
  await watch(page, [account.name, AMOUNT, person.email, 'Записать']);
  // A frozen tab hears nothing of what the others do, and nobody repeats it.
  await page.addInitScript(() => {
    const deaf = () => document.documentElement.dataset.deaf === 'true';
    Object.defineProperty(BroadcastChannel.prototype, 'onmessage', {
      set(this: BroadcastChannel, listener: (e: MessageEvent) => void) {
        this.addEventListener('message', (e) => deaf() || listener.call(this, e));
      },
    });
  });
  await page.goto('/sign-in');
  await person.openSession(page);
  await page.goto(`/accounts/${account.id}`);
  await setPin(page);
  await closed(page);
  const unlock = async () => {
    await expect.poll(() => deviceLock(page, 'unlock', PIN)).toBe('ok');
    await expect(lockScreen(page)).toHaveCount(0);
  };
  await unlock();
  // From here the time of this page stands still, and goes only where it is moved.
  await page.evaluate(() => {
    let at = Date.now();
    Date.now = () => at;
    Object.assign(window, { pass: (ms: number) => (at += ms) });
  });
  const pass = (ms: number) =>
    page.evaluate((ms) => (window as unknown as { pass: (ms: number) => void }).pass(ms), ms);
  await page.getByTestId('account-record').click();
  await draft(page).fill('55');

  const away = async (ms: number) => {
    expect(await turn(page, 'hidden')).toEqual([]);
    await pass(ms);
    return turn(page, 'visible');
  };
  await away(59_999);
  await expect(draft(page)).toHaveValue('55');
  expect(await away(60_000)).toEqual([]);
  await closed(page);
  await forget(page);
  expect(await seen(page)).toEqual([]);
  await unlock();
  await expect(draft(page)).toHaveValue('55');

  // On screen and untouched. Focus is what a woken computer sends.
  const look = async (ms: number) => {
    await pass(ms);
    await page.evaluate(() => window.dispatchEvent(new Event('focus')));
  };
  await look(299_999);
  await page.waitForTimeout(300);
  await expect(draft(page)).toHaveValue('55');
  await look(1);
  await closed(page);
  await unlock();

  const other = await otherTab('/accounts');
  await closed(other);
  expect(await deviceLock(other, 'unlock', PIN)).toBe('ok');
  // A passing message about the balance is on the screen as the tab falls asleep.
  await page.bringToFront();
  await whileOffline(async () => {
    await expect.poll(() => page.evaluate(() => navigator.onLine)).toBe(false);
    await page.locator('[data-slot="quick-action-confirm"]').click();
    await expect(page.locator('[data-sonner-toast]')).toHaveCount(1);
  });
  await page.evaluate(() => (document.documentElement.dataset.deaf = 'true'));
  expect(await deviceLock(other, 'lockNow')).toBe('ok');
  await closed(other);
  // It has heard nothing: what is on it would stay for as long as it sleeps.
  await expect(lockScreen(page)).toHaveCount(0);
  await expect(page.getByTestId('account-card')).toContainText(account.name);
  await expect(page.locator('[data-sonner-toast]')).toHaveCount(1);
  expect(await away(0)).toEqual([]);
  await closed(page);
  await forget(page);
  expect(await seen(page)).toEqual([]);
  await unlock();
  await expect(page.getByTestId('account-card')).toContainText('55');
  await expect(page.locator('[data-sonner-toast]')).toHaveCount(0);
});

test('the next person never sees the previous one, closed or open, and has a lock of their own', async ({
  page,
  person,
}) => {
  const admin = client('E2E_SUPABASE_SERVICE_ROLE_KEY');
  const previous = await createTrackedLocalUser(admin, 'task-120-');
  try {
    const account = await person.createAccount('Next owner');
    await watch(page, [previous.user.email]);
    await page.goto('/sign-in');
    const [saved] = storageState(await signIn(admin, previous.user.id, previous.user.email))
      .origins[0]!.localStorage;
    await page.evaluate(({ name, value }) => localStorage.setItem(name, value), saved!);
    await page.goto('/settings');
    await setPin(page);
    await closed(page);
    await forget(page);
    /** Someone signs in on another tab: the token is on the device, and the provider says so. */
    const comeBack = (token: { name: string; value: string }) =>
      page.evaluate(({ name, value }) => {
        localStorage.setItem(name, value);
        const channel = new BroadcastChannel(name);
        channel.postMessage({ event: 'SIGNED_IN', session: JSON.parse(value) });
        channel.close();
      }, token);

    const next = storageState(await person.session()).origins[0]!.localStorage[0]!;
    await comeBack(next);
    await expect(page.getByTestId('dash-accounts')).toContainText(account.name);
    await expect(lockScreen(page)).toHaveCount(0);
    expect(new URL(page.url()).pathname).toBe('/');
    expect(await seen(page)).not.toContain('text');

    // Their own lock is their own, and the previous person's PIN is still on the device.
    const nextPin = '864209';
    await setPin(page, nextPin);
    await closed(page);
    expect(
      await page.evaluate(
        () =>
          new Promise<number>((resolve) => {
            const open = indexedDB.open('magermoney-privacy');
            open.onsuccess = () => {
              const rows = open.result.transaction('owners').objectStore('owners').getAll();
              rows.onsuccess = () => {
                open.result.close();
                resolve(rows.result.filter((row) => row.binding).length);
              };
            };
          }),
      ),
    ).toBe(2);

    // Back to the previous person, who learns of it when they open their lock, however late.
    await comeBack(saved!);
    await expect.poll(() => page.evaluate(() => document.querySelector('nav') === null)).toBe(true);
    await page.waitForTimeout(4500);
    await closed(page);
    await expect(page.locator('body')).not.toContainText('Теперь здесь');
    await expect.poll(() => deviceLock(page, 'unlock', PIN)).toBe('ok');
    await expect(page.getByText('Теперь здесь аккаунт')).toBeVisible();
    expect(await seen(page)).toContain('text');

    // Now it is open, and the next one signs in over it: what was opened was not theirs.
    await comeBack(next);
    await closed(page);
    await forget(page);
    expect(await seen(page)).toEqual([]);
    // Nobody types a PIN sooner: a dismissed message takes a quarter of a second to leave.
    await page.waitForTimeout(300);
    expect(await deviceLock(page, 'unlock', PIN)).not.toBe('ok');
    await closed(page);
    expect(await deviceLock(page, 'unlock', nextPin)).toBe('ok');
    await expect(page.getByTestId('dash-accounts')).toContainText(account.name);
    expect(await seen(page)).not.toContain('text');
  } finally {
    await previous.cleanup();
  }
});

test('a waiting balance goes out behind the lock, and a sign-out given up over one keeps it', async ({
  page,
  person,
  whileOffline,
}) => {
  const account = await person.createAccount('Queue account');
  const path = `/accounts/${account.id}`;
  const rows = async () => (await (await person.api('GET', path + '/balances')).json()).length;
  const initial = await rows();
  await watch(page, [account.name, AMOUNT, person.email, 'Записать']);
  await page.goto('/sign-in');
  await person.openSession(page);
  await page.goto(path);
  await setPin(page);
  await closed(page);
  expect(await deviceLock(page, 'unlock', PIN)).toBe('ok');

  const record = async (value: string) => {
    await page.getByTestId('account-record').click();
    await draft(page).fill(value);
    await whileOffline(async () => {
      await expect.poll(() => page.evaluate(() => navigator.onLine)).toBe(false);
      await page.locator('[data-slot="quick-action-confirm"]').click();
      await expect(page.getByTestId('balance-form')).toBeHidden();
      await expect
        .poll(() =>
          page.evaluate(
            () =>
              new Promise<number>((resolve) => {
                const open = indexedDB.open('keyval-store');
                open.onsuccess = () => {
                  const read = open.result
                    .transaction('keyval')
                    .objectStore('keyval')
                    .get('REACT_QUERY_OFFLINE_CACHE');
                  read.onsuccess = () => {
                    open.result.close();
                    resolve(JSON.parse(read.result).clientState.mutations.length);
                  };
                };
              }),
          ),
        )
        .toBe(1);
      await page.goto('about:blank');
    });
  };
  await record('23');
  expect(await rows()).toBe(initial);
  await page.goto(path);
  await closed(page);
  await expect.poll(rows, { timeout: 15_000 }).toBe(initial + 1);
  expect(await seen(page)).toEqual([]);
  expect(await deviceLock(page, 'unlock', PIN)).toBe('ok');
  await expect(page.getByTestId('account-card')).toContainText('23');

  /*
   * One more, held on the device: the person is told of it before leaving, not at the lock.
   * The network is really gone: with a mere `offline` event the server still answers, the
   * app believes the answer and the write goes out. Both screens on the way out are opened
   * before: Playwright's WebKit loads no new file without a network.
   */
  const toSettings = async () => {
    // The account's screen has the way back in that corner; Home has the person.
    await page.getByRole('navigation').locator('a[href="/"]').first().click();
    await page.locator('main a[href="/settings"]').first().click();
    await expect(page.getByTestId('settings-sign-out')).toBeVisible();
  };
  await toSettings();
  await page.goBack();
  await page.goBack();
  await whileOffline(async () => {
    await expect.poll(() => page.evaluate(() => navigator.onLine)).toBe(false);
    await page.getByTestId('account-record').click();
    await draft(page).fill('24');
    await page.locator('[data-slot="quick-action-confirm"]').click();
    await expect(page.getByTestId('balance-form')).toBeHidden();
    expect(await deviceLock(page, 'lockNow')).toBe('ok');
    await closed(page);
    await expect(lockScreen(page)).not.toContainText(/\d/);
    expect(await deviceLock(page, 'unlock', PIN)).toBe('ok');
    await toSettings();
    await page.getByTestId('settings-sign-out').click();
    await expect(page.getByRole('alertdialog')).toContainText(/1|одн/i);
    await page.getByTestId('settings-sign-out-cancel').click();
    await expect(page.getByRole('alertdialog')).toHaveCount(0);
  });
  // Staying costs nothing: the write is still there, and goes.
  await expect.poll(rows, { timeout: 15_000 }).toBe(initial + 2);
});

test('after a failed start of the cache, Retry leads to the lock and nothing else', async ({
  page,
  person,
}) => {
  const account = await person.createAccount('Retried account');
  await watch(page, [account.name, AMOUNT, person.email, 'Записать']);
  await page.addInitScript(() => {
    Object.defineProperty(window, 'indexedDB', { value: indexedDB });
    const open = indexedDB.open.bind(indexedDB);
    indexedDB.open = (name, version) => {
      if (name === 'keyval-store' && sessionStorage.getItem('deny'))
        throw new DOMException('Denied', 'SecurityError');
      return open(name, version);
    };
  });
  await page.goto('/sign-in');
  await person.openSession(page);
  const path = `/accounts/${account.id}`;
  await page.goto(path);
  await setPin(page);
  await closed(page);
  expect(await deviceLock(page, 'unlock', PIN)).toBe('ok');
  await expect(page.getByTestId('account-card')).toContainText(AMOUNT);

  await page.evaluate(() => sessionStorage.setItem('deny', 'true'));
  await page.goto(path);
  const retry = page.getByRole('button', { name: 'Повторить' });
  await expect(retry).toBeVisible({ timeout: 10_000 });
  expect(await seen(page)).toEqual([]);
  await page.evaluate(() => sessionStorage.removeItem('deny'));
  await retry.click();
  await closed(page);
  await page.waitForLoadState('networkidle');
  expect(await seen(page)).toEqual([]);
  // Nothing on the screen acts on the account: whatever Tab reaches belongs to the lock.
  for (let i = 0; i < 6; i++) {
    await page.keyboard.press('Tab');
    expect(await seen(page)).toEqual([]);
  }
  expect(await deviceLock(page, 'unlock', PIN)).toBe('ok');
  await expect(page.getByTestId('account-card')).toContainText(AMOUNT);
  expect(new URL(page.url()).pathname).toBe(path);
});

test('every install carries the ways to open the lock', async ({ page, person }) => {
  await page.goto('/sign-in');
  /* The install fetches the whole app first, and beside other browsers that takes more than the usual wait. */
  await expect
    .poll(() => page.evaluate(() => !!navigator.serviceWorker.controller), { timeout: 28_000 })
    .toBe(true);
  const ways = [...chunksWith('PBKDF2'), ...chunksWith('navigator.credentials')];
  expect(ways.length).toBeGreaterThanOrEqual(2);
  /** Of files nobody has asked for yet: this person has no PIN. */
  const missing = await page.evaluate(async (ways) => {
    const urls = (
      await Promise.all(
        (await caches.keys()).map(async (name) =>
          (await (await caches.open(name)).keys()).map((r) => new URL(r.url).pathname),
        ),
      )
    ).flat();
    const wanted = new Set(ways);
    for (const url of wanted) {
      const code = await (await fetch(url)).text();
      for (const [, path] of code.matchAll(/(?:from|import)\s*\(?["']\.\/([\w.-]+\.js)["']/g))
        wanted.add('/assets/' + path);
    }
    return [...wanted].filter((url) => !urls.includes(url));
  }, ways);
  expect(missing).toEqual([]);
  expect(person.id).toBeTruthy();
});

test('with the server gone and the browser started anew, the PIN opens the app with its amounts still hidden', async ({
  playwright,
  browserName,
  person,
  environment,
}) => {
  // WebKit's offline mode cuts the page off from its service worker too, so here it is
  // the server that goes away. The API does not know this address, so the test asks it for the page.
  const account = await person.createAccount('Offline account');
  await person.api('PATCH', '/me', { defaultCurrency: 'USD' });
  const server = await serveBuild();
  const profile = mkdtempSync(join(tmpdir(), 'task-120-'));
  const start = async () => {
    const context = await playwright[browserName].launchPersistentContext(profile);
    await slowFrames(context);
    watchContext(context, test.info().annotations);
    return context;
  };
  let context = await start();
  try {
    await context.exposeFunction('ask', async (url: string, init: RequestInit) => {
      const answer = await fetch(url, init);
      return { status: answer.status, body: await answer.text() };
    });
    await context.addInitScript((api) => {
      const { ask } = window as unknown as {
        ask: (url: string, init: object) => Promise<{ status: number; body: string }>;
      };
      const real = window.fetch.bind(window);
      window.fetch = async (input, init) => {
        const url = input instanceof Request ? input.url : String(input);
        if (!url.startsWith(api)) return real(input, init);
        const headers = Object.fromEntries(new Headers(init?.headers));
        const { status, body } = await ask(url, {
          method: init?.method,
          headers,
          body: init?.body,
        });
        return new Response(status === 204 ? null : body, {
          status,
          headers: { 'content-type': 'application/json' },
        });
      };
    }, environment.api);
    let page = context.pages()[0] ?? (await context.newPage());
    await page.goto(server.origin + '/sign-in');
    await expect.poll(() => page.evaluate(() => !!navigator.serviceWorker.controller)).toBe(true);
    await page.evaluate(
      ({ name, value }) => localStorage.setItem(name, value),
      storageState(await person.session()).origins[0]!.localStorage[0]!,
    );
    await page.goto(server.origin + '/');
    await expect(page.getByTestId('capital-total')).toContainText(AMOUNT, { timeout: 10_000 });
    await page.getByTestId('home-hide-amounts').click();
    await expect.poll(() => hiddenOnDevice(page)).toBe(true);
    await setPin(page);
    await closed(page);
    await page.waitForTimeout(1500); // Longer than the second within which the cache is saved.
    await context.close();
    await server.close();

    context = await start();
    await watch(context, [person.email, account.name, AMOUNT]);
    page = context.pages()[0] ?? (await context.newPage());
    await page.goto(server.origin + '/');
    await closed(page);
    expect(await seen(page)).toEqual([]);
    expect(await deviceLock(page, 'unlock', '000000')).toBe('wrong');
    expect(await deviceLock(page, 'unlock', PIN)).toBe('ok');
    await expect(lockScreen(page)).toHaveCount(0);
    await expect(page.getByRole('navigation').first()).toBeVisible();
    // Behind the PIN the money is there without a network, and stays covered until it is asked for.
    const total = page.getByTestId('capital-total');
    await expect(total).toContainText('Сумма скрыта');
    await expect(page.locator('body')).not.toContainText(AMOUNT);
    await page.getByTestId('home-hide-amounts').click();
    await expect(total).toContainText(AMOUNT);
  } finally {
    await context.close();
    await server.close();
    rmSync(profile, { recursive: true, force: true });
  }
});
