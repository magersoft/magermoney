import { expect, test } from './fixtures/local';

for (const failure of ['stall', 'denied'] as const) {
  test(`warns before showing forms and offers a fresh start after a storage ${failure}`, async ({
    page,
  }) => {
    await page.addInitScript((failure) => {
      if (failure === 'denied') localStorage.setItem('locale', 'en');
      // Keep the patched factory alive. WebKit can recreate the JS wrapper
      // between attempts, making the second open succeed unintentionally.
      Object.defineProperty(window, 'indexedDB', { value: indexedDB });
      const open = indexedDB.open.bind(indexedDB);
      indexedDB.open = (name, version) => {
        if (name === 'keyval-store' && !sessionStorage.getItem('allow-open')) {
          const root = document.documentElement;
          root.dataset.opening = String(Number(root.dataset.opening ?? '0') + 1);
          if (failure === 'denied') throw new DOMException('Denied', 'SecurityError');
          return {} as IDBOpenDBRequest;
        }
        return open(name, version);
      };
    }, failure);
    await page.goto('/sign-in');
    await expect(page.locator('html')).toHaveAttribute('data-opening', '2', { timeout: 6000 });
    const english = failure === 'denied';
    const warning = page.getByRole('alert');
    await expect(warning).toBeVisible({ timeout: 6000 });
    await expect(warning).toContainText(
      english ? 'New entries cannot be saved offline' : 'Без сети новые записи не сохраняются',
    );
    await expect(page.locator('input')).toHaveCount(0);
    const retry = page.getByRole('button', { name: english ? 'Retry' : 'Повторить' });
    await expect(retry).toBeEnabled();
    await expect(retry).toBeInViewport();
    await page.evaluate(() => sessionStorage.setItem('allow-open', 'true'));
    await retry.click();
    await expect(page.getByRole('heading', { name: english ? 'Sign in' : 'Вход' })).toBeVisible();
  });
}

test('a late first open cannot reclaim a write after the retry sent it', async ({
  page,
  person,
  environment,
  whileOffline,
}) => {
  const account = await person.createAccount('Startup');
  const path = '/accounts/' + account.id;
  const balances = path + '/balances';
  const rows = async () => (await (await person.api('GET', balances)).json()).length;
  const initial = await rows();
  // Observe the app's requests before a service worker can handle them.
  // Only the first server response is synthetic. The replay goes to the local API.
  await page.addInitScript((url) => {
    const fetch = window.fetch.bind(window);
    window.fetch = async (input, init) => {
      if (input === url && init?.method === 'POST') {
        const posts = Number(sessionStorage.getItem('posts')) + 1;
        sessionStorage.setItem('posts', String(posts));
        if (posts === 1)
          return Response.json({ code: 'not_newest', message: 'Refused' }, { status: 409 });
      }
      return fetch(input, init);
    };
  }, environment.api + balances);
  const posts = () => page.evaluate(() => Number(sessionStorage.getItem('posts')));
  await page.goto('/sign-in');
  await person.openSession(page);
  await page.goto(path);
  const record = page.getByTestId('account-record');
  const notice = page.getByTestId('unsaved-notice');
  const prepare = async (value: string) => {
    await record.click();
    const sheet = page.getByTestId('balance-form');
    await sheet.locator('[data-slot="quick-action-amount"] input').fill(value);
    const save = sheet.locator('[data-slot="quick-action-confirm"]');
    await expect(save).toBeEnabled();
    return async () => {
      await expect.poll(() => page.evaluate(() => navigator.onLine)).toBe(false);
      await save.click();
      await expect(sheet).toBeHidden();
    };
  };
  const counts = () =>
    page.evaluate(async () => {
      const db = await new Promise<IDBDatabase>((resolve, reject) => {
        const open = indexedDB.open('keyval-store');
        open.onsuccess = () => resolve(open.result);
        open.onerror = () => reject(open.error);
      });
      try {
        const request = db
          .transaction('keyval')
          .objectStore('keyval')
          .get('REACT_QUERY_OFFLINE_CACHE');
        const raw = await new Promise<string>((resolve, reject) => {
          request.onsuccess = () => resolve(request.result);
          request.onerror = () => reject(request.error);
        });
        const state = JSON.parse(raw).clientState;
        const cards = state.queries.find(
          (q: { queryKey: string[] }) => q.queryKey[1] === 'unsaved',
        );
        return [state.mutations.length, cards?.state.data.length ?? 0];
      } finally {
        db.close();
      }
    });
  const first = await prepare('17');
  await whileOffline(async () => {
    await first();
    await expect.poll(counts).toEqual([1, 0]);
  });
  await expect.poll(posts).toBe(1);
  await expect.poll(counts).toEqual([0, 1]);
  // Begin the next entry with the committed refusal and a fresh form.
  await page.reload();
  await expect(notice).toBeVisible();
  const next = await prepare('23');
  await whileOffline(async () => {
    await next();
    await expect.poll(counts).toEqual([1, 1]);
    expect(await posts()).toBe(1);
    await page.goto('about:blank');
  });

  await page.addInitScript(() => {
    const open = indexedDB.open.bind(indexedDB);
    let held = sessionStorage.getItem('held') === 'true';
    indexedDB.open = (name, version) => {
      const request = open(name, version);
      if (name === 'keyval-store' && !held) {
        held = true;
        sessionStorage.setItem('held', 'true');
        request.addEventListener(
          'success',
          (event) => {
            event.stopImmediatePropagation();
            document.addEventListener(
              'release-open',
              () => {
                request.dispatchEvent(new Event('success'));
                document.documentElement.dataset.released = 'true';
              },
              { once: true },
            );
          },
          { once: true },
        );
      }
      return request;
    };
  });
  await page.goto(path);
  await expect(record).toBeVisible({ timeout: 8000 });
  await expect(notice).toBeVisible();
  await expect.poll(counts).toEqual([0, 1]);
  expect(await rows()).toBe(initial + 1);
  expect(await posts()).toBe(2);
  await page.evaluate(() => document.dispatchEvent(new Event('release-open')));
  await expect(page.locator('html')).toHaveAttribute('data-released', 'true');
  await expect.poll(counts).toEqual([0, 1]);
  await page.reload();
  await expect(notice).toBeVisible({ timeout: 8000 });
  expect(await counts()).toEqual([0, 1]);
  expect(await rows()).toBe(initial + 1);
  expect(await posts()).toBe(2);
});
