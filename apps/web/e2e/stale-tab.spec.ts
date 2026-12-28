import type { Page } from '@playwright/test';
import { expect, test } from './fixtures/local';
import { client, createTrackedLocalUser, signIn, storageState } from './support/demo-user';

/** Whose the stored cache is, and the writes waiting in it. */
const stored = (page: Page) =>
  page.evaluate(async () => {
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const open = indexedDB.open('keyval-store');
      open.onsuccess = () => resolve(open.result);
      open.onerror = () => reject(open.error);
    });
    try {
      if (!db.objectStoreNames.contains('keyval')) return { owner: undefined, queue: [] };
      const request = db
        .transaction('keyval')
        .objectStore('keyval')
        .get('REACT_QUERY_OFFLINE_CACHE');
      const raw = await new Promise<string | undefined>((resolve, reject) => {
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
      });
      const state = raw ? JSON.parse(raw).clientState : { queries: [], mutations: [] };
      const owner = state.queries.find(
        (q: { queryKey: string[] }) => q.queryKey[0] === 'offline' && q.queryKey[1] === 'owner',
      );
      return {
        owner: owner?.state.data as string | undefined,
        queue: state.mutations.map((m: { state: { variables: unknown } }) => m.state.variables),
      };
    } finally {
      db.close();
    }
  });

for (const moment of ['background', 'late answer', 'background, locked'] as const) {
  test(`a tab with an old session leaves the next owner’s queue alone: ${moment}`, async ({
    context,
    page,
    person,
    environment,
    otherTab,
  }) => {
    const admin = client('E2E_SUPABASE_SERVICE_ROLE_KEY');
    const previous = await createTrackedLocalUser(admin, 'task-144-');
    try {
      const account = await person.createAccount('Next owner');
      const path = '/accounts/' + account.id;
      const balances = path + '/balances';
      const rows = async () => (await (await person.api('GET', balances)).json()).length;
      const initial = await rows();

      // In the page, not on the network: WebKit cannot route or cut a page's requests
      // apart from its service worker's. What is let through goes to the local API.
      await context.addInitScript(
        ({ accounts, balances, rates }) => {
          const fetch = window.fetch.bind(window);
          const until = async (done: () => boolean) => {
            while (!done()) await new Promise((resolve) => setTimeout(resolve, 20));
          };
          window.fetch = (input, init) => {
            const asked = document.documentElement.dataset;
            if (input === rates) asked.rates = 'asked';
            asked.waiting = String(Number(asked.waiting ?? 0) + 1);
            return answer(input, init).finally(() => {
              asked.waiting = String(Number(asked.waiting) - 1);
            });
          };
          const answer: typeof window.fetch = async (input, init) => {
            if (input === accounts && sessionStorage.getItem('hold') === 'answer') {
              sessionStorage.setItem('hold', 'held');
              const response = await fetch(input, init);
              await until(() => sessionStorage.getItem('hold') === null);
              return response;
            }
            if (input === balances && init?.method === 'POST') {
              await until(() => localStorage.getItem('posts') !== null);
              localStorage.setItem('posts', String(Number(localStorage.getItem('posts')) + 1));
            }
            return fetch(input, init);
          };
        },
        {
          accounts: environment.api + '/accounts',
          balances: environment.api + balances,
          rates: environment.api + '/rates',
        },
      );
      const switched = () =>
        page.evaluate(() => document.documentElement.dataset.switched === 'true');
      const posts = () => page.evaluate(() => localStorage.getItem('posts'));

      // The previous person's tab. While `data-asleep` is set, no event reaches it, as
      // in a tab the phone froze: it would otherwise hear of the sign-in in time.
      await page.addInitScript(() => {
        // The message leaves after a few seconds, so the page itself keeps note of it.
        new MutationObserver(() => {
          if (document.body?.textContent.includes('Теперь здесь аккаунт'))
            document.documentElement.dataset.switched = 'true';
        }).observe(document, { subtree: true, childList: true, characterData: true });
        const asleep = () => document.documentElement?.dataset.asleep === 'true';
        for (const type of ['visibilitychange', 'focus', 'storage'])
          window.addEventListener(type, (e) => asleep() && e.stopImmediatePropagation(), true);
        const listen = BroadcastChannel.prototype.addEventListener;
        BroadcastChannel.prototype.addEventListener = function (
          type: string,
          listener: EventListenerOrEventListenerObject | null,
        ) {
          listen.call(this, type, (e: Event) => {
            if (asleep()) return;
            if (typeof listener === 'function') listener.call(this, e);
            else listener?.handleEvent(e);
          });
        };
      });
      await page.goto('/sign-in');
      await page.evaluate(
        ({ name, value }) => localStorage.setItem(name, value),
        storageState(await signIn(admin, previous.user.id, previous.user.email)).origins[0]!
          .localStorage[0]!,
      );
      if (moment === 'background, locked')
        await page.evaluate(async (owner) => {
          const db = await new Promise<IDBDatabase>((resolve, reject) => {
            const open = indexedDB.open('magermoney-privacy');
            open.onupgradeneeded = () => open.result.createObjectStore('owners');
            open.onsuccess = () => resolve(open.result);
            open.onerror = () => reject(open.error);
          });
          const pin = {
            version: 1,
            iterations: 600_000,
            salt: new Uint8Array(16),
            digest: new Uint8Array(32),
          };
          const binding = { pin, failures: 0, retryAt: 0 };
          const lock = {
            version: 1,
            owner,
            hidden: false,
            hideGeneration: 0,
            revision: 1,
            binding,
          };
          const tx = db.transaction('owners', 'readwrite');
          tx.objectStore('owners').put(lock, owner);
          await new Promise((resolve) => (tx.oncomplete = resolve));
          db.close();
        }, previous.user.id);
      if (moment === 'late answer')
        await page.evaluate(() => sessionStorage.setItem('hold', 'answer'));
      await page.goto('/accounts');
      await expect.poll(async () => (await stored(page)).owner).toBe(previous.user.id);
      if (moment === 'late answer')
        await expect.poll(() => page.evaluate(() => sessionStorage.getItem('hold'))).toBe('held');
      await expect(page.getByRole('navigation')).toHaveCount(moment.endsWith('locked') ? 0 : 1);
      // Every request reads the token, and through it learns of a change of person. A tab
      // still loading when the next one signs in would follow them before it ever slept.
      if (moment === 'background') await expect(page.getByTestId('accounts-add')).toBeVisible();
      // The rates are asked for last, by a part of the app that is loaded on its own.
      if (!moment.endsWith('locked'))
        await expect
          .poll(() => page.evaluate(() => document.documentElement.dataset.rates))
          .toBe('asked');
      await expect
        .poll(() => page.evaluate(() => document.documentElement.dataset.waiting ?? '0'))
        .toBe(moment === 'late answer' ? '1' : '0');

      await page.evaluate(() => (document.documentElement.dataset.asleep = 'true'));

      // The next person signs in and writes a balance with no network, then closes the tab.
      await person.openSession(page);
      const theirs = await otherTab(path);
      await theirs.getByTestId('account-record').click();
      const sheet = theirs.getByTestId('balance-form');
      await sheet.locator('[data-slot="quick-action-amount"] input').fill('23');
      const save = sheet.locator('[data-slot="quick-action-confirm"]');
      await expect(save).toBeEnabled();
      await theirs.evaluate(() => window.dispatchEvent(new Event('offline')));
      await save.click();
      await expect(sheet).toBeHidden();
      await expect.poll(async () => (await stored(theirs)).queue.length).toBe(1);
      const before = await stored(theirs);
      expect(before.owner).toBe(person.id);
      await theirs.close();
      // Still the previous person's, or the rest would prove nothing.
      expect(await switched()).toBe(false);

      await page.evaluate((late) => {
        delete document.documentElement.dataset.asleep;
        if (late) return sessionStorage.removeItem('hold');
        Object.defineProperty(document, 'visibilityState', {
          configurable: true,
          get: () => 'hidden',
        });
        document.dispatchEvent(new Event('visibilitychange'));
      }, moment === 'late answer');
      // Longer than the second within which a tab saves what changed.
      await page.waitForTimeout(1500);
      expect(await stored(page)).toEqual(before);
      // The tab has caught up: it is the next person's now, and says so.
      expect(await switched()).toBe(true);
      expect(await rows()).toBe(initial);

      // From here the balance may go out.
      await page.evaluate(() => localStorage.setItem('posts', '0'));
      // The next person comes back. Whichever tab sends the balance, it goes once.
      const back = await otherTab(path);
      await expect(back.getByTestId('account-record')).toBeVisible();
      await expect.poll(rows).toBe(initial + 1);
      await expect.poll(async () => (await stored(back)).queue).toEqual([]);
      await back.reload();
      await expect(back.getByTestId('account-record')).toBeVisible();
      await back.waitForTimeout(1500);
      expect(await posts()).toBe('1');
      expect(await rows()).toBe(initial + 1);
      expect((await stored(back)).owner).toBe(person.id);
    } finally {
      await previous.cleanup();
    }
  });
}

test('two open windows send what each wrote without a network once, in the order it was written', async ({
  context,
  page,
  person,
  environment,
  otherTab,
  whileOffline,
}) => {
  const account = await person.createAccount('Two windows');
  const path = '/accounts/' + account.id;
  const list = async () =>
    (await (await person.api('GET', path + '/balances')).json()) as { amount: string }[];
  // Counted in the page: a request of the page is not told apart from its worker's in WebKit.
  await context.addInitScript((balances) => {
    const fetch = window.fetch.bind(window);
    window.fetch = (input, init) => {
      if (input === balances && init?.method === 'POST')
        localStorage.setItem(`post-${crypto.randomUUID()}`, String(init.body));
      return fetch(input, init);
    };
  }, `${environment.api}${path}/balances`);
  const posts = () =>
    page.evaluate(() => Object.keys(localStorage).filter((key) => key.startsWith('post-')).length);
  await page.goto('/sign-in');
  await person.openSession(page);
  await page.goto(path);
  const other = await otherTab(path);
  const card = (one: Page) => one.getByTestId('account-card');
  for (const one of [page, other]) await expect(card(one)).toContainText('734,29');
  const before = (await list()).length;

  await whileOffline(async () => {
    for (const [one, amount, waiting] of [
      [page, '23', 1],
      [other, '41', 2],
    ] as const) {
      await expect.poll(() => one.evaluate(() => navigator.onLine)).toBe(false);
      await one.getByTestId('account-record').click();
      await one.locator('[data-slot="quick-action-amount"] input').fill(amount);
      await one.locator('[data-slot="quick-action-confirm"]').click();
      await expect(one.getByTestId('balance-form')).toBeHidden();
      await expect.poll(async () => (await stored(one)).queue.length).toBe(waiting);
    }
  });

  await expect.poll(async () => (await list()).length, { timeout: 15_000 }).toBe(before + 2);
  await expect.poll(async () => (await stored(page)).queue).toEqual([]);
  await expect(card(other)).toContainText('41,00');
  // Longer than the second within which a tab saves what changed, and takes another turn.
  await page.waitForTimeout(1500);
  expect(await posts()).toBe(2);
  expect((await list()).map((entry) => Number(entry.amount))).toEqual([41, 23, 734.29]);

  // A window does not hear of what another one sent: it asks again when the person
  // comes back to it and its answer is over a minute old.
  await page.evaluate(() => {
    const now = Date.now;
    Date.now = () => now() + 61_000;
    document.dispatchEvent(new Event('visibilitychange', { bubbles: true }));
  });
  await expect(card(page)).toContainText('41,00');
});
