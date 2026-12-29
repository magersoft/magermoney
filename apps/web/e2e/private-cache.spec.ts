import { expect, test } from './fixtures/local';
import { client, createTrackedLocalUser, signIn, storageState } from './support/demo-user';

test('a late response cannot follow the previous owner into an offline restart', async ({
  page,
  context,
  person,
  environment,
}) => {
  const admin = client('E2E_SUPABASE_SERVICE_ROLE_KEY');
  const previous = await createTrackedLocalUser(admin, 'task-115-');
  let release!: () => void;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  try {
    const session = await signIn(admin, previous.user.id, previous.user.email);
    const accounts = environment.api + '/accounts';
    const old = 'Earlier owner';
    const created = await fetch(accounts, {
      method: 'POST',
      headers: {
        authorization: `Bearer ${session.access_token}`,
        'content-type': 'application/json',
      },
      body: JSON.stringify({
        name: old,
        bank: 'Test',
        country: 'PT',
        currency: 'USD',
        kind: 'bank_account',
      }),
    });
    expect(created.status).toBe(201);
    const current = await person.createAccount('Current owner');
    await page.goto('/sign-in');
    await expect.poll(() => page.evaluate(() => !!navigator.serviceWorker.controller)).toBe(true);
    await page.evaluate(
      ({ name, value }) => localStorage.setItem(name, value),
      storageState(session).origins[0]!.localStorage[0]!,
    );

    // Hold the real server response until B has a live screen. Do not navigate
    // or abort A's request when the auth provider announces the new session.
    let held = false;
    await page.route(accounts, async (route) => {
      if (held) return route.continue();
      const response = await route.fetch();
      held = response.ok() && (await response.text()).includes(old);
      await gate;
      await route.fulfill({ response });
    });
    await page.goto('/accounts');
    await expect.poll(() => held).toBe(true);
    await person.openSession(page);
    await page.evaluate(
      ({ name, value }) => {
        const channel = new BroadcastChannel(name);
        channel.postMessage({ event: 'SIGNED_IN', session: JSON.parse(value) });
        channel.close();
      },
      storageState(await person.session()).origins[0]!.localStorage[0]!,
    );
    await expect(page.getByTestId('dash-accounts')).toContainText(current.name);
    const late = page.waitForResponse((r) => r.url() === accounts);
    release();
    expect((await (await late).text()).includes(old)).toBe(true);
    await expect(page.getByTestId('dash-accounts')).toContainText(current.name);
    await expect(page.getByText(old)).toHaveCount(0);
    expect(await page.evaluate(() => caches.has('api'))).toBe(false);

    await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
    await expect
      .poll(() =>
        page.evaluate(async (name) => {
          const db = await new Promise<IDBDatabase>((resolve) => {
            const open = indexedDB.open('keyval-store');
            open.onsuccess = () => resolve(open.result);
          });
          const read = db
            .transaction('keyval')
            .objectStore('keyval')
            .get('REACT_QUERY_OFFLINE_CACHE');
          db.close();
          return new Promise<boolean>((resolve) => {
            read.onsuccess = () => resolve(read.result?.includes(name) === true);
          });
        }, current.name),
      )
      .toBe(true);
    await page.close();
    await context.setOffline(true);
    const next = await context.newPage();
    await next.goto('/accounts');
    await expect(next.getByRole('link', { name: current.name })).toBeVisible();
    await expect(next.getByText(old)).toHaveCount(0);
    // Home reads the transfers now, and nothing before this read the goals.
    await next.goto('/goals');
    await expect(next.getByText('Нет связи с сервером')).toBeVisible();
  } finally {
    release();
    await previous.cleanup();
  }
});
