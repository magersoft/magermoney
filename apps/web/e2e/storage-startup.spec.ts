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
    await expect(page.locator('html')).toHaveAttribute(
      'data-opening',
      failure === 'stall' ? '3' : '2',
      { timeout: 6000 },
    );
    const english = failure === 'denied';
    const warning = page.getByRole('alert');
    await expect(warning).toBeVisible({ timeout: 6000 });
    await expect(warning).toContainText(
      english ? 'New entries can’t be saved offline' : 'Без сети новые записи не сохраняются',
    );
    await expect(warning).toContainText(
      english
        ? 'Entries already on the server are unaffected'
        : 'Записи, которые уже на сервере, не пострадали',
    );
    await expect(warning).toContainText(
      english
        ? 'Unsent entries may exist only on this device'
        : 'Неотправленные могут быть только на этом устройстве',
    );
    await expect(warning).toContainText(
      english
        ? 'don’t uninstall the app or clear its data'
        : 'не удаляйте приложение и не очищайте его данные',
    );
    await expect(warning).toContainText(english ? 'Close the other' : 'Закройте другие');
    await expect(warning).toContainText(
      english ? 'restart your phone or browser' : 'перезапустите телефон или браузер',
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

for (const step of ['open', 'two opens', 'commit', 'locks', 'connection'] as const) {
  const title =
    step === 'connection'
      ? 'two failed opens preserve the snapshot and retry sends the parked write once'
      : step === 'two opens'
        ? 'two late opens cannot reclaim a write after the last read recovers'
        : `a late ${step} cannot reclaim a write after recovery`;
  test(title, async ({ context, page, person, environment, whileOffline }) => {
    const account = await person.createAccount('Startup');
    const path = '/accounts/' + account.id;
    const balances = path + '/balances';
    const rows = async () => (await (await person.api('GET', balances)).json()).length;
    const initial = await rows();
    // Observe the app's requests before a service worker can handle them.
    // Only the first server response is synthetic. The replay goes to the local API.
    await context.addInitScript((url) => {
      const fetch = window.fetch.bind(window);
      window.fetch = async (input, init) => {
        if (input === url && init?.method === 'POST') {
          const posts = Number(localStorage.getItem('posts')) + 1;
          localStorage.setItem('posts', String(posts));
          if (posts === 1)
            return Response.json({ code: 'not_newest', message: 'Refused' }, { status: 409 });
        }
        return fetch(input, init);
      };
    }, environment.api + balances);
    const posts = () => page.evaluate(() => Number(localStorage.getItem('posts')));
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
    const snapshot = () =>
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
          return raw;
        } finally {
          db.close();
        }
      });
    const counts = async () => {
      const state = JSON.parse(await snapshot()).clientState;
      const cards = state.queries.find((q: { queryKey: string[] }) => q.queryKey[1] === 'unsaved');
      return [state.mutations.length, cards?.state.data.length ?? 0];
    };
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
    let before: string | undefined;
    await whileOffline(async () => {
      await next();
      await expect.poll(counts).toEqual([1, 1]);
      expect(await posts()).toBe(1);
      if (step === 'connection') before = await snapshot();
      await page.goto('about:blank');
    });

    if (step === 'connection') {
      await page.addInitScript(() => {
        if (sessionStorage.getItem('interrupted')) return;
        sessionStorage.setItem('interrupted', 'true');
        Object.defineProperty(window, 'indexedDB', { value: indexedDB });
        const open = indexedDB.open.bind(indexedDB);
        let attempts = 0;
        indexedDB.open = (name, version) => {
          if (name === 'keyval-store' && ++attempts <= 2) {
            document.documentElement.dataset.attempts = String(attempts);
            throw new DOMException('Connection lost', 'UnknownError');
          }
          return open(name, version);
        };
      });
      await page.goto(path);
      const retry = page.getByRole('button', { name: 'Повторить' });
      await expect(retry).toBeVisible();
      await expect(page.locator('html')).toHaveAttribute('data-attempts', '2');
      await expect(record).toHaveCount(0);
      expect(await posts()).toBe(1);
      expect((await snapshot()) === before).toBe(true);
      await retry.click();
      // The button reloads the document. Read IndexedDB in the new page.
      await expect(record).toBeVisible({ timeout: 8000 });
      await expect.poll(counts).toEqual([0, 1]);
    } else if (step !== 'open' && step !== 'two opens') {
      await page.addInitScript((step) => {
        if (sessionStorage.getItem('interrupted')) return;
        sessionStorage.setItem('interrupted', 'true');
        function hold(resume: () => void) {
          document.documentElement.dataset.held = step;
          document.addEventListener(
            'release',
            () => {
              resume();
              document.documentElement.dataset.released = 'true';
            },
            { once: true },
          );
        }
        if (step === 'locks') {
          // WebKit collects an unreferenced wrapper together with the patch on it.
          Object.defineProperty(navigator, 'locks', { value: navigator.locks });
          const query = navigator.locks.query.bind(navigator.locks);
          navigator.locks.query = () => {
            navigator.locks.query = query;
            return new Promise((resolve) => hold(() => resolve({ held: [] })));
          };
          return;
        }
        // Withhold only the notification. The real claim has committed.
        const put = IDBObjectStore.prototype.put;
        IDBObjectStore.prototype.put = function (value, key) {
          const request = put.call(this, value, key);
          if (key === 'REACT_QUERY_OFFLINE_CACHE') {
            IDBObjectStore.prototype.put = put;
            const tx = this.transaction;
            tx.addEventListener(
              'complete',
              (event) => {
                event.stopImmediatePropagation();
                hold(() => tx.dispatchEvent(new Event('complete')));
              },
              { once: true },
            );
          }
          return request;
        };
      }, step);
      await page.goto(path);
      await expect(page.locator('html')).toHaveAttribute('data-held', step);
      // Each answer of the storage gives the next step its own time, so the exact words
      // may come late on a busy machine. By the limit of a start there is a button anyway.
      const retry = page.getByRole('button', { name: 'Повторить' });
      const reload = page.getByRole('button', { name: 'Обновить страницу' });
      await expect(retry.or(reload)).toBeVisible({ timeout: 12_000 });
      await expect(retry).toBeVisible({ timeout: 20_000 });
      await expect(reload).toHaveCount(0);
      await expect(record).toHaveCount(0);
      expect(await counts()).toEqual([1, 1]);
      // Nothing that keeps another tab from the queue. The lock on a worker that is
      // still installing may be held for as long as the browser likes, and stops nobody.
      expect(
        await page.evaluate(async () =>
          (await navigator.locks.query()).held?.filter((lock) =>
            /^magermoney:(tab|shown|queue):/.test(lock.name ?? ''),
          ),
        ),
      ).toEqual([]);

      // A peer can recover without ever receiving the original event.
      const peer = await context.newPage();
      await peer.goto(path);
      await expect(peer.getByTestId('unsaved-notice')).toBeVisible();
      await expect.poll(counts).toEqual([0, 1]);
      expect(await posts()).toBe(2);
      expect(await rows()).toBe(initial + 1);
      await page.evaluate(() => document.dispatchEvent(new Event('release')));
      await expect(page.locator('html')).toHaveAttribute('data-released', 'true');
      await expect(retry).toBeVisible();
      await expect(record).toHaveCount(0);
      await retry.click();
    } else {
      await page.addInitScript(
        (count) => {
          // WebKit collects an unreferenced wrapper together with the patch on it.
          Object.defineProperty(window, 'indexedDB', { value: indexedDB });
          const open = indexedDB.open.bind(indexedDB);
          let held = Number(sessionStorage.getItem('held'));
          indexedDB.open = (name, version) => {
            const request = open(name, version);
            if (name === 'keyval-store' && held < count) {
              sessionStorage.setItem('held', String(++held));
              request.addEventListener(
                'success',
                (event) => {
                  event.stopImmediatePropagation();
                  document.addEventListener(
                    'release-open',
                    () => {
                      request.dispatchEvent(new Event('success'));
                      document.documentElement.dataset.released = String(
                        Number(document.documentElement.dataset.released ?? 0) + 1,
                      );
                    },
                    { once: true },
                  );
                },
                { once: true },
              );
            }
            return request;
          };
        },
        step === 'open' ? 1 : 2,
      );
      await page.goto(path);
      await expect(record).toBeVisible({ timeout: 8000 });
      await expect(notice).toBeVisible();
      await expect.poll(counts).toEqual([0, 1]);
      expect(await rows()).toBe(initial + 1);
      expect(await posts()).toBe(2);
      await page.evaluate(() => document.dispatchEvent(new Event('release-open')));
      await expect(page.locator('html')).toHaveAttribute(
        'data-released',
        step === 'open' ? '1' : '2',
      );
      await expect.poll(counts).toEqual([0, 1]);
      await page.reload();
    }
    await expect(notice).toBeVisible({ timeout: 8000 });
    expect(await counts()).toEqual([0, 1]);
    expect(await rows()).toBe(initial + 1);
    expect(await posts()).toBe(2);
  });
}
