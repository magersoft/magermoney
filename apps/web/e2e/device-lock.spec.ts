import type { BrowserContext, Page } from '@playwright/test';
import { expect, test } from './fixtures/local';
import { client, createTrackedLocalUser, signIn, storageState } from './support/demo-user';
import { chunksWith, deviceLock } from './support/device-lock';

/**
 * The closed screen in the built PWA (ADR 0024), in Chromium and WebKit. The PIN
 * is real: PBKDF2, IndexedDB and the module people get. Only its buttons are
 * not there yet, so the checks press on the module itself.
 */

const PIN = '135790';
/** The opening balance of the fixture's account. */
const AMOUNT = '734';

/**
 * Notes, from the first byte on and whatever the frame, anything of the account
 * in the document: by what kind it was, never the thing itself.
 */
const watch = (target: Page | BrowserContext, names: string[]) =>
  target.addInitScript((names) => {
    const seen = new Set<string>();
    const parts: Record<string, string> = {
      canvas: 'canvas',
      toast: '[data-sonner-toast]',
      dialog: '[role="dialog"], [role="alertdialog"]',
      shell: 'nav, header',
      field: 'input, textarea',
      record: '[data-testid="account-record"], [data-testid="home-hide-amounts"]',
    };
    const look = () => {
      const root = document.documentElement;
      if (!root) return;
      if (names.some((name) => root.outerHTML.includes(name))) seen.add('text');
      if (document.title && document.title !== 'Magermoney') seen.add('title');
      for (const [kind, selector] of Object.entries(parts))
        if (document.querySelector(selector)) seen.add(kind);
      const focus = document.activeElement;
      if (focus && focus !== document.body && focus !== root)
        if (!focus.closest('[data-slot="lock-screen"]')) seen.add('focus');
    };
    new MutationObserver(look).observe(document, {
      subtree: true,
      childList: true,
      characterData: true,
      attributes: true,
    });
    document.addEventListener('focusin', look, true);
    Object.assign(window, { seen, look });
  }, names);
type Watched = Window & { seen: Set<string>; look: () => void };
const seen = (page: Page) =>
  page.evaluate(() => {
    const { seen, look } = window as unknown as Watched;
    look();
    return [...seen].sort();
  });
const forget = (page: Page) => page.evaluate(() => (window as unknown as Watched).seen.clear());

const lockScreen = (page: Page) => page.locator('[data-slot="lock-screen"]');
const closed = (page: Page) => expect(lockScreen(page).getByRole('heading')).toBeVisible();

/** Sets the PIN once the device has said there is none. */
const setPin = (page: Page) =>
  expect.poll(() => deviceLock(page, 'enroll', PIN, PIN), { timeout: 15_000 }).toBe('ok');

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
    await page.waitForLoadState('networkidle');
    expect(await seen(page), path).toEqual(expect.arrayContaining(['shell', 'text', 'title']));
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

test('the next person never sees the previous one behind their lock', async ({ page, person }) => {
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

    await person.openSession(page);
    await page.evaluate(
      ({ name, value }) => {
        const channel = new BroadcastChannel(name);
        channel.postMessage({ event: 'SIGNED_IN', session: JSON.parse(value) });
        channel.close();
      },
      storageState(await person.session()).origins[0]!.localStorage[0]!,
    );
    await expect(page.getByTestId('dash-accounts')).toContainText(account.name);
    await expect(lockScreen(page)).toHaveCount(0);
    expect(new URL(page.url()).pathname).toBe('/');
    expect(await seen(page)).not.toContain('text');

    // Their own lock is their own, and the previous person's PIN is still on the device.
    await setPin(page);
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
  } finally {
    await previous.cleanup();
  }
});

test('a waiting balance goes out behind the lock, and signing out still warns of one', async ({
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

  // One more, held on the device: the person is told of it before leaving, not at the lock.
  await page.route('**' + path + '/balances', (route) =>
    route.request().method() === 'POST' ? route.abort() : route.fallback(),
  );
  await page.getByTestId('account-record').click();
  await draft(page).fill('24');
  await page.evaluate(() => window.dispatchEvent(new Event('offline')));
  await page.locator('[data-slot="quick-action-confirm"]').click();
  await expect(page.getByTestId('balance-form')).toBeHidden();
  expect(await deviceLock(page, 'lockNow')).toBe('ok');
  await closed(page);
  await expect(lockScreen(page)).not.toContainText(/\d/);
  expect(await deviceLock(page, 'unlock', PIN)).toBe('ok');
  // The account's screen has the way back in that corner; Home has the person.
  await page.getByRole('navigation').locator('a[href="/"]').first().click();
  await page.locator('main a[href="/settings"]').first().click();
  await page.getByTestId('settings-sign-out').click();
  await expect(page.getByRole('alertdialog')).toContainText(/1|одн/i);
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
  await expect.poll(() => page.evaluate(() => !!navigator.serviceWorker.controller)).toBe(true);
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
