import { once } from 'node:events';
import { cp, mkdtemp, rename, rm } from 'node:fs/promises';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import type { Page } from '@playwright/test';
import { expect, test } from './fixtures/local';
import { createClient } from '@supabase/supabase-js';

// Local only. Serve a disposable copy of the first build with vite preview.
// The second build replaces it while Chromium is holding a POST (ADR 0021).
test.skip(process.env.E2E_PWA_UPDATE !== '1', 'Needs two local builds and an isolated preview');

async function queue(page: Page) {
  return page.evaluate(async () => {
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const open = indexedDB.open('keyval-store');
      open.onsuccess = () => resolve(open.result);
      open.onerror = () => reject(open.error);
    });
    try {
      const read = db.transaction('keyval').objectStore('keyval').get('REACT_QUERY_OFFLINE_CACHE');
      const raw = await new Promise<string | undefined>((resolve, reject) => {
        read.onsuccess = () => resolve(read.result);
        read.onerror = () => reject(read.error);
      });
      if (!raw) return null;
      const cache = JSON.parse(raw) as { buster: string; clientState: { mutations: unknown[] } };
      return { release: cache.buster, count: cache.clientState.mutations.length };
    } finally {
      db.close();
    }
  });
}

/** Asked from a blank page: it is no client of the worker, so it does not hold the old one. */
async function waitingWorker(blank: Page) {
  const browser = await blank.context().newCDPSession(blank);
  const activated = new Set<string>();
  const waiting = new Set<string>();
  let changed = () => {};
  browser.on('ServiceWorker.workerVersionUpdated', ({ versions }) => {
    for (const { versionId, status } of versions) {
      if (status === 'installed') waiting.add(versionId);
      if (status === 'activated') activated.add(versionId);
    }
    changed();
  });
  await browser.send('ServiceWorker.enable');
  const until = (reached: () => boolean) =>
    new Promise<void>((resolve) => {
      changed = () => void (reached() && resolve());
      changed();
    });
  await until(() => waiting.size > 0);
  return { activated: () => until(() => [...waiting].every((id) => activated.has(id))) };
}

for (const manual of [true, false]) {
  const title = manual
    ? 'only the confirming window updates and only after the POST'
    : 'a new worker waits for the open draft and the single replay of a parked balance';
  test(title, async ({ page, context, baseURL }) => {
    const url = process.env.E2E_SUPABASE_URL!;
    const api = process.env.E2E_API_URL!;
    for (const local of [url, api, baseURL!]) expect(new URL(local).hostname).toBe('127.0.0.1');
    const admin = createClient(url, process.env.E2E_SUPABASE_SERVICE_ROLE_KEY!);
    const email = `${process.env.E2E_EMAIL_PREFIX ?? 'task-106-'}${crypto.randomUUID()}@magermoney.test`;
    const created = await admin.auth.admin.createUser({ email, email_confirm: true });
    if (!created.data.user) throw new Error('Local test user creation failed');
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const live = '.turbo/task-106/live';
    const stage = await mkdtemp('.turbo/task-106/switch-');
    let switched = false;
    try {
      const link = await admin.auth.admin.generateLink({ type: 'magiclink', email });
      const anon = createClient(url, process.env.E2E_SUPABASE_ANON_KEY!);
      const {
        data: { session },
      } = await anon.auth.verifyOtp({
        token_hash: link.data.properties!.hashed_token,
        type: 'magiclink',
      });
      if (!session) throw new Error('Local sign-in failed');
      const headers = {
        authorization: `Bearer ${session.access_token}`,
        'content-type': 'application/json',
      };
      const account = await fetch(`${api}/accounts`, {
        method: 'POST',
        headers,
        body: JSON.stringify({
          name: 'Test',
          bank: 'Test',
          country: 'PT',
          currency: 'USD',
          kind: 'bank_account',
        }),
      });
      expect(account.status).toBe(201);
      const { id } = await account.json();
      const path = `/accounts/${id}`;
      const balances = `${api}${path}/balances`;
      const rows = async () => {
        const result = await fetch(balances, { headers });
        expect(result.ok).toBe(true);
        return (await result.json()).length;
      };
      expect(await rows()).toBe(0);
      await page.goto('/sign-in');
      await page.evaluate(async (value) => {
        await navigator.serviceWorker.ready;
        localStorage.setItem('sb-127-auth-token', value);
      }, JSON.stringify(session));
      const other = manual ? await context.newPage() : undefined;
      if (other) {
        await other.goto('/accounts/new');
        await other.getByTestId('form-name').locator('input').fill('Unfinished');
        await page.bringToFront();
      }
      await page.goto(path);
      const record = page.getByTestId('account-record');
      const form = page.getByTestId('balance-form');
      const input = form.locator('[data-slot="quick-action-amount"] input');
      await record.click();
      expect(await page.evaluate(() => !!navigator.serviceWorker.controller)).toBe(true);
      await context.setOffline(true);
      await input.fill('17');
      await form.locator('[data-slot="quick-action-confirm"]').click();
      await expect(form).toBeHidden();
      await expect.poll(async () => (await queue(page))?.count).toBe(1);
      const first = await queue(page);
      await record.click();
      await input.fill('23');
      const draft = await input.inputValue();
      expect(draft.length).toBeGreaterThan(0);

      let posts = 0;
      await context.route(balances, async (route) => {
        if (route.request().method() === 'POST') {
          posts++;
          await gate;
        }
        await route.continue();
      });
      let navigations = 0;
      page.on('framenavigated', (frame) => {
        if (frame === page.mainFrame()) navigations++;
      });
      await context.setOffline(false);
      await expect.poll(() => posts).toBe(1);
      // A real deploy removes old chunks. Restore the first build after each case.
      await cp('dist', stage + '/next', { recursive: true });
      await rename(live, stage + '/previous');
      switched = true;
      await rename(stage + '/next', live);
      await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
      const waiting = () =>
        page.evaluate(async () => (await navigator.serviceWorker.ready).waiting?.state);
      await expect.poll(() => (navigations ? 'reloaded' : waiting())).toBe('installed');
      expect(await queue(page)).toEqual(first);
      expect(await rows()).toBe(0);
      const update = page.getByRole('button', { name: 'Обновить', exact: true });
      const dialog = page.getByRole('alertdialog');
      const confirm = dialog.getByRole('button', { name: 'Обновить', exact: true });
      if (manual) {
        await page.keyboard.press('Escape');
        await expect(form).toBeHidden();
        await expect(page.getByText('Доступна новая версия')).toBeVisible();
        await update.click();
        await expect(dialog).toContainText('Несохранённые данные формы');
        await expect(confirm).toBeDisabled();
        await dialog.getByRole('button', { name: 'Позже' }).click();
        await expect(dialog).toBeHidden();
      }
      const response = page.waitForResponse(
        (r) => r.url() === balances && r.request().method() === 'POST',
      );
      release();
      expect((await response).status()).toBe(201);
      await expect.poll(async () => (await queue(page))?.count).toBe(0);
      expect(await waiting()).toBe('installed');
      expect(navigations).toBe(0);
      let next = page;
      if (other) {
        await update.click();
        await expect(confirm).toBeEnabled();
        await Promise.all([page.waitForEvent('load'), confirm.click()]);
        expect(navigations).toBe(1);
        const typed = other.getByTestId('form-name').locator('input');
        await expect(typed).toHaveValue('Unfinished');
        // The update elsewhere takes nothing from this window: it asks before the form is left.
        const plan = other.locator('a[href="/plan"]:visible').first();
        const question = other.getByRole('alertdialog');
        await plan.click();
        await question.getByTestId('form-stay').click();
        await expect(question).toBeHidden();
        await expect(typed).toHaveValue('Unfinished');
        // The new worker can still serve the old tab's hashed code. No second
        // consent, automatic reload or copy of HTML or private data.
        const scripts = await other.evaluate(async () => {
          const cache = await caches.open('previous-scripts');
          const files = await cache.keys();
          return files.map((file) => {
            const url = new URL(file.url);
            return {
              script:
                url.origin === location.origin &&
                !url.search &&
                /^\/assets\/[\w.-]+\.js$/.test(url.pathname),
              plan: url.pathname.startsWith('/assets/PlanPage-'),
            };
          });
        });
        expect(scripts.some((file) => file.plan)).toBe(true);
        expect(scripts.every((file) => file.script)).toBe(true);
        await plan.click();
        await question.getByTestId('form-leave').click();
        await expect(other.locator('#plan-panel')).toBeVisible();
        await expect(question).toBeHidden();
      } else {
        await expect(form).toBeVisible();
        expect((await input.inputValue()) === draft).toBe(true);
        next = await context.newPage();
        const worker = await waitingWorker(next);
        await page.close();
        // The browser lets the old worker go a moment after its last window. One opened
        // before that is rightly given the old release, and keeps the new one waiting.
        await worker.activated();
        await next.goto(path);
      }
      await expect(next.getByTestId('account-record')).toBeVisible();
      await expect
        .poll(async () => {
          const current = await queue(next);
          return !!current?.release && current.release !== first?.release;
        })
        .toBe(true);
      expect(await next.evaluate(() => !!navigator.serviceWorker.controller)).toBe(true);
      expect((await queue(next))?.count).toBe(0);
      expect(await rows()).toBe(1);
      expect(posts).toBe(1);
    } finally {
      release();
      const { error } = await admin.auth.admin.deleteUser(created.data.user.id);
      if (switched) {
        await rename(live, stage + '/next');
        await rename(stage + '/previous', live);
      }
      await rm(stage, { recursive: true });
      expect(error === null).toBe(true);
    }
  });
}

/*
 * The window that wrote it is gone, and so is its release. What the old one had on screen
 * before the write is no longer true, so a refusal must not bring it back either.
 */
test('a write refused after its window and its release are gone shows what the server has', async ({
  page,
  context,
  person,
  environment,
}) => {
  // Hears a request and never answers. One held by the route instead is let through to the
  // API when its window closes, and then the write is saved after all.
  const silence = createServer(() => {}).listen(0, '127.0.0.1');
  await once(silence, 'listening');
  const nowhere = `http://127.0.0.1:${(silence.address() as AddressInfo).port}/`;
  const { id, name } = await person.createAccount('Outlived account');
  const path = `/accounts/${id}`;
  const balances = `${environment.api}${path}/balances`;
  const live = '.turbo/task-106/live';
  const stage = await mkdtemp('.turbo/task-106/switch-');
  let switched = false;
  try {
    await page.goto('/sign-in');
    await expect.poll(() => page.evaluate(() => !!navigator.serviceWorker.controller)).toBe(true);
    await person.openSession(page);
    await page.goto(path);
    const card = page.getByTestId('account-card');
    await expect(card).toContainText('734,29');
    await context.setOffline(true);
    await page.getByTestId('account-record').click();
    await page.locator('[data-slot="quick-action-amount"] input').fill('17');
    await page.locator('[data-slot="quick-action-confirm"]').click();
    await expect(card).toContainText('17,00');
    await expect.poll(async () => (await queue(page))?.count).toBe(1);
    const first = await queue(page);

    // Elsewhere the balance moves on, and here the write is held on its way while the release changes.
    await person.api('POST', `${path}/balances`, { amount: '900.41' });
    let posts = 0;
    let gone = false;
    let refuse!: () => void;
    const refused = new Promise<void>((resolve) => (refuse = resolve));
    await context.route(balances, async (route) => {
      if (route.request().method() !== 'POST') return route.fallback();
      posts++;
      if (!gone) return route.continue({ url: nowhere }); // Its window closes first.
      await refused;
      await route.fulfill({
        status: 409,
        headers: { 'access-control-allow-origin': '*' },
        json: { code: 'not_newest', message: 'Refused' },
      });
    });
    await context.setOffline(false);
    await expect.poll(() => posts).toBe(1);
    await cp('dist', stage + '/next', { recursive: true });
    await rename(live, stage + '/previous');
    switched = true;
    await rename(stage + '/next', live);
    await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
    await expect
      .poll(() => page.evaluate(async () => (await navigator.serviceWorker.ready).waiting?.state))
      .toBe('installed');
    const next = await context.newPage();
    const worker = await waitingWorker(next);
    await page.close();
    gone = true;
    await worker.activated();

    // Not even for the moment between the refusal and the next answer.
    await next.addInitScript(() => {
      new MutationObserver(() => {
        // In the card alone: further down the journal has that entry, and rightly so.
        const card = document.querySelector('[data-testid="account-card"]');
        if (card?.textContent.includes('734,29')) sessionStorage.setItem('old', 'seen');
      }).observe(document, { subtree: true, childList: true, characterData: true });
    });
    await next.goto(path);
    const shown = next.getByTestId('account-card');
    await expect(shown).toContainText('900,41');
    await expect.poll(() => posts).toBe(2);
    // Refused over a screen that is already right, or there would be nothing to spoil.
    refuse();
    const notice = next.getByTestId('unsaved-notice');
    await expect(notice).toBeVisible({ timeout: 20_000 });
    expect(posts).toBe(2);
    expect((await queue(next))?.release).not.toBe(first?.release);
    await expect(shown).toContainText('900,41');
    await expect(shown).not.toContainText(/734,29|17,00/);
    expect(await next.evaluate(() => sessionStorage.getItem('old'))).toBeNull();
    // It is refused and not lost: the amount is there to be put right.
    await notice.click();
    await expect(next.getByTestId('unsaved-sheet')).toContainText('17,00');
    await expect(next.getByTestId('unsaved-sheet')).toContainText(name);
    await next.reload();
    await expect(shown).toContainText('900,41');
    await expect(notice).toBeVisible();
    const rows = (await (await person.api('GET', `${path}/balances`)).json()) as unknown[];
    expect(rows).toHaveLength(2);
  } finally {
    silence.closeAllConnections();
    silence.close();
    if (switched) {
      await rename(live, stage + '/next');
      await rename(stage + '/previous', live);
    }
    await rm(stage, { recursive: true });
  }
});

// For this migration the first build must actually contain the old NetworkFirst rule.
if (process.env.E2E_LEGACY_API_CACHE === '1') {
  test('a new document refuses the legacy controller even when deletion fails', async ({
    page,
    context,
    person,
    environment,
  }) => {
    const account = await person.createAccount('Owner marker');
    const accounts = environment.api + '/accounts';
    const live = '.turbo/task-106/live';
    const stage = await mkdtemp('.turbo/task-106/switch-');
    let switched = false;
    try {
      await page.goto('/sign-in');
      await expect.poll(() => page.evaluate(() => !!navigator.serviceWorker.controller)).toBe(true);
      await person.openSession(page);
      await page.goto('/accounts');
      await expect(page.getByRole('link', { name: account.name })).toBeVisible();
      const first = await queue(page);
      expect(first?.release).toBeTruthy();
      await expect
        .poll(() =>
          page.evaluate(async (url) => !!(await caches.match(url, { cacheName: 'api' })), accounts),
        )
        .toBe(true);

      await cp('dist', stage + '/next', { recursive: true });
      await rename(live, stage + '/previous');
      switched = true;
      await rename(stage + '/next', live);
      // A precache miss loads new HTML under the real, still active old worker.
      await page.evaluate(async () => {
        const name = (await caches.keys()).find((key) => key.includes('precache'))!;
        const cache = await caches.open(name);
        const request = (await cache.keys()).find(
          (r) => new URL(r.url).pathname === '/index.html',
        )!;
        if (!(await cache.delete(request))) throw new Error('Missing precached document');
        await (await navigator.serviceWorker.ready).update();
      });
      await expect
        .poll(() => page.evaluate(async () => (await navigator.serviceWorker.ready).waiting?.state))
        .toBe('installed');
      await page.addInitScript(() => {
        const remove = caches.delete.bind(caches);
        caches.delete = async (name) => {
          if (name !== 'api') return remove(name);
          sessionStorage.setItem('refused', 'yes');
          throw new DOMException('Denied');
        };
      });
      await page.reload();
      await expect.poll(() => page.evaluate(() => sessionStorage.getItem('refused'))).toBe('yes');
      await expect(page.getByTestId('accounts-offline')).toBeVisible({ timeout: 10000 });
      await expect(page.getByRole('link', { name: account.name })).toHaveCount(0);
      expect((await queue(page))?.release).not.toBe(first?.release);
      await context.setOffline(true);
      // Positive control. A plain fetch would still get that private answer.
      expect(
        await page.evaluate(
          async ({ url, name }) => (await (await fetch(url)).text()).includes(name),
          { url: accounts, name: account.name },
        ),
      ).toBe(true);
      await context.setOffline(false);
      await page.close();
      const next = await context.newPage();
      await next.goto('/accounts');
      await expect(next.getByRole('link', { name: account.name })).toBeVisible();
      await expect.poll(() => next.evaluate(() => caches.has('api'))).toBe(false);
    } finally {
      if (switched) {
        await rename(live, stage + '/next');
        await rename(stage + '/previous', live);
      }
      await rm(stage, { recursive: true });
    }
  });
}
