import { cp, mkdtemp, rename, rm } from 'node:fs/promises';
import { expect, test, type Page } from '@playwright/test';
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

for (const manual of [true, false]) {
  const title = manual
    ? 'only the confirming window updates and only after the POST'
    : 'a new worker waits for the open draft and the single replay of a parked balance';
  test(title, async ({ page, context, baseURL }) => {
    const url = process.env.E2E_SUPABASE_URL!;
    const api = process.env.E2E_API_URL!;
    for (const local of [url, api, baseURL!]) expect(new URL(local).hostname).toBe('127.0.0.1');
    const admin = createClient(url, process.env.E2E_SUPABASE_SERVICE_ROLE_KEY!);
    const email = `task-106-${crypto.randomUUID()}@magermoney.test`;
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
        await other.getByTestId('form-name').fill('Unfinished');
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
        await expect(other.getByTestId('form-name')).toHaveValue('Unfinished');
        // The old window may need a full navigation to fetch a missing lazy chunk.
        await other.locator('a[href="/plan"]:visible').first().click();
        await expect(other.locator('#plan-panel')).toBeVisible();
      } else {
        await expect(form).toBeVisible();
        expect((await input.inputValue()) === draft).toBe(true);
        await page.close();
        next = await context.newPage();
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
