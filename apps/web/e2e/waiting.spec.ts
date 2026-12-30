import type { Locator, Page, Route } from '@playwright/test';
import { expect, test, type Person } from './fixtures/local';

/**
 * What a wait looks like (TASK-204), in Chromium and WebKit against the real API. The
 * server is held by hand, so nothing here depends on how fast the machine is. What
 * becomes of a wait that is too long is `long-writes.spec.ts`.
 */

test.describe.configure({ mode: 'parallel', timeout: 60_000 });
test.use({ serviceWorkers: 'block' });

/** `PENDING_AFTER` and `PENDING_FOR`. */
const APPEARS = 200;
const STAYS = 400;
const RINGS = '[data-slot="pending-ring"]';

const field = (page: Page, id: string) => page.locator(`[data-testid="${id}"] input`);
const count = async (person: Person, list: string) =>
  ((await (await person.api('GET', list)).json()) as unknown[]).length;
const box = (of: Locator) =>
  of.evaluate((el) => {
    const { width, height } = el.getBoundingClientRect();
    return [width, height].map(Math.round);
  });

/** The writes to one address wait for `answer`: the real one, or what it is given. */
async function hold(page: Page, url: string, method = 'POST') {
  let sent = 0;
  let answer!: (given?: Parameters<Route['fulfill']>[0]) => void;
  const said = new Promise<Parameters<Route['fulfill']>[0]>((done) => (answer = done));
  await page.route(url, async (route) => {
    if (route.request().method() !== method) return route.fallback();
    sent += 1;
    const given = await said;
    await (given ? route.fulfill(given) : route.continue()).catch(() => undefined);
  });
  return { sent: () => sent, answer };
}

/** When a ring came and went, by the page's own clock, whatever the test was doing then. */
async function watchRings(page: Page) {
  await page.evaluate((rings) => {
    const seen: { on: number; off?: number }[] = [];
    Object.assign(window, { seen });
    new MutationObserver(() => {
      const there = document.querySelector(rings) !== null;
      const last = seen.at(-1);
      const now = performance.now();
      if (there && (!last || last.off !== undefined)) seen.push({ on: now });
      else if (!there && last && last.off === undefined) last.off = now;
    }).observe(document, { subtree: true, childList: true });
  }, RINGS);
  return () =>
    page.evaluate(() => (window as unknown as { seen: { on: number; off?: number }[] }).seen);
}

/** The app writes its cache to the device a moment after it has the data. */
const onDevice = (page: Page, text: string) =>
  expect
    .poll(() =>
      page.evaluate(
        (text) =>
          new Promise<boolean>((resolve, reject) => {
            const request = indexedDB.open('keyval-store');
            request.onerror = () => reject(request.error);
            request.onsuccess = () => {
              const db = request.result;
              const all = db.transaction('keyval').objectStore('keyval').getAll();
              all.onsuccess = () => {
                resolve(JSON.stringify(all.result).includes(text));
                db.close();
              };
            };
          }),
        text,
      ),
    )
    .toBe(true);

async function goalForm(page: Page, person: Person) {
  await page.goto('/sign-in');
  await person.openSession(page);
  await page.goto('/goals/new');
  await field(page, 'goal-name').fill('Alpha');
  await field(page, 'goal-target').fill('500');
  await expect(page.getByTestId('goal-currency')).toContainText('EUR');
  return page.getByTestId('form-submit');
}

/** Waiting is not «cannot be pressed»: the two are told apart by all of this. */
async function expectWaiting(button: Locator, words: string, before: number[], name: string) {
  await expect(button).toHaveAttribute('aria-busy', 'true');
  await expect(button).toHaveAttribute('aria-disabled', 'true');
  expect(await button.evaluate((el: HTMLButtonElement) => el.disabled)).toBe(false);
  await expect(button.locator(RINGS)).toBeVisible();
  await expect(button.getByText(words)).toBeVisible();
  /* The words are for the eye: it is still the same button to who hears it. */
  await expect(button).toHaveAccessibleName(name);
  expect(await box(button)).toEqual(before);
}

test('a form waits in its button, takes one press, and leaves with the answer', async ({
  page,
  person,
  environment,
}) => {
  const save = await goalForm(page, person);
  const before = await box(save);
  const lists = await hold(page, `${environment.api}/goals`, 'GET');
  const server = await hold(page, `${environment.api}/goals`);
  await save.focus();
  await page.keyboard.press('Enter');
  await expectWaiting(save, 'Создаём…', before, 'Создать цель');
  await expect(save).toBeFocused();

  await save.evaluate((el: HTMLElement) => el.click());
  await page.keyboard.press('Enter');
  await field(page, 'goal-name').press('Enter');
  expect(server.sent()).toBe(1);

  /* The list is read again behind the form, and the form does not stay for it. */
  server.answer();
  await expect(save).toHaveCount(0);
  await expect(page.getByTestId('goal-verdict').or(page.getByText('Alpha')).first()).toBeVisible();
  lists.answer();
  expect(await count(person, '/goals')).toBe(1);
  expect(server.sent()).toBe(1);
});

test('a refusal gives the button back, and the next press writes one record', async ({
  page,
  person,
  environment,
}) => {
  const save = await goalForm(page, person);
  const url = `${environment.api}/goals`;
  const server = await hold(page, url);
  await save.click();
  await expect(save.locator(RINGS)).toBeVisible();
  server.answer({
    status: 500,
    json: { error: { code: 'internal', message: 'no' } },
    headers: { 'access-control-allow-origin': '*' },
  });
  await expect(page.getByRole('alert')).toBeVisible();
  await expect(save).not.toHaveAttribute('aria-busy', 'true');
  await expect(save.locator(RINGS)).toHaveCount(0);
  await expect(save).toBeEnabled();
  expect(await count(person, '/goals')).toBe(0);

  await page.unroute(url);
  await save.click();
  await expect(save).toHaveCount(0);
  expect(await count(person, '/goals')).toBe(1);
});

test('a quick answer draws no ring, and one that was drawn does not blink', async ({
  page,
  person,
  environment,
}) => {
  const save = await goalForm(page, person);
  const rings = await watchRings(page);
  const refuse = (after: number) => async (route: Route) => {
    if (route.request().method() !== 'POST') return route.fallback();
    if (after) await new Promise((done) => setTimeout(done, after));
    await route.fulfill({
      status: 500,
      json: { error: { code: 'internal', message: 'no' } },
      headers: { 'access-control-allow-origin': '*' },
    });
  };
  const url = `${environment.api}/goals`;
  await page.route(url, refuse(0));
  await save.click();
  await expect(page.getByRole('alert')).toBeVisible();
  await page.waitForTimeout(APPEARS + 100);
  expect(await rings()).toEqual([]);

  await page.unroute(url);
  await page.route(url, refuse(APPEARS + 60));
  await save.click();
  await expect.poll(async () => (await rings()).at(-1)?.off).toBeDefined();
  const drawn = await rings();
  expect(drawn).toHaveLength(1);
  /* A frame or two is what the observer may miss. */
  expect(drawn[0]!.off! - drawn[0]!.on).toBeGreaterThan(STAYS - 40);
});

test('a sheet and a deletion wait in the button that was pressed', async ({
  page,
  person,
  environment,
}) => {
  const { id } = await person.createAccount('Alpha');
  await page.goto('/sign-in');
  await person.openSession(page);
  await page.goto(`/accounts/${id}`);
  await page.getByTestId('account-record').click();
  await page.locator('[data-slot="quick-action-amount"] input').fill('20');
  const confirm = page.locator('[data-slot="quick-action-confirm"]');
  /* The sheet slides in, and its button with it. */
  await expect.poll(async () => (await box(confirm))[1]).toBeGreaterThan(40);
  const before = await box(confirm);
  const write = await hold(page, `${environment.api}/accounts/${id}/balances`);
  await confirm.click();
  await expectWaiting(confirm, 'Записываем…', before, 'Записать');
  await confirm.evaluate((el: HTMLElement) => el.click());
  expect(write.sent()).toBe(1);
  write.answer();
  await expect(confirm).toHaveCount(0);
  expect(await count(person, `/accounts/${id}/balances`)).toBe(2);

  await page.locator('[data-testid^="balance-entry-"]').first().click();
  const remove = page.getByTestId('balance-delete');
  await expect(remove).toBeVisible();
  const size = await box(remove);
  const gone = await hold(page, `${environment.api}/balances/**`, 'DELETE');
  const goneToo = await hold(page, `${environment.api}/accounts/${id}/balances/**`, 'DELETE');
  await remove.click();
  await page.getByTestId('balance-delete-confirm').click();
  await expect(page.getByTestId('balance-delete-confirm')).toHaveCount(0);
  await expectWaiting(remove, 'Удаляем…', size, 'Удалить запись');
  gone.answer();
  goneToo.answer();
  await expect(remove).toHaveCount(0);
  expect(gone.sent() + goneToo.sent()).toBe(1);
  expect(await count(person, `/accounts/${id}/balances`)).toBe(1);
});

test('a button with room for longer words keeps its size and its name', async ({
  page,
  person,
  environment,
}) => {
  const { id } = await person.createAccount('Alpha');
  let answer!: () => void;
  const held = new Promise<void>((done) => (answer = done));
  let broken = true;
  await page.route(`${environment.api}/accounts/${id}/balances**`, async (route) => {
    if (broken) return route.fulfill({ status: 404, json: { code: 'not_found' } });
    await held;
    await route.fallback();
  });
  await page.goto('/sign-in');
  await person.openSession(page);
  await page.goto(`/accounts/${id}`);
  const retry = page.getByTestId('account-journal-retry');
  await expect(retry).toHaveAccessibleName('Повторить', { timeout: 20_000 });
  const before = await box(retry);
  broken = false;
  await retry.click();
  await expectWaiting(retry, 'Повторяем…', before, 'Повторить');
  answer();
  await expect(retry).toHaveCount(0);
  await expect(page.locator('[data-testid^="balance-entry-"]')).toHaveCount(1);
});

test('with less motion the ring stands still, and the words are there', async ({
  page,
  person,
  environment,
}) => {
  const save = await goalForm(page, person);
  const server = await hold(page, `${environment.api}/goals`);
  await save.click();
  const ring = save.locator(RINGS);
  await expect(ring).toBeVisible();
  const turns = () => ring.evaluate((el) => el.getAnimations().length);
  expect(await turns()).toBe(1);
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await expect.poll(turns).toBe(0);
  await expect(ring).toBeVisible();
  await expect(save.getByText('Создаём…')).toBeVisible();
  server.answer();
  await expect(save).toHaveCount(0);
});

test('what comes in the place of a skeleton moves nothing that already stands', async ({
  page,
  person,
  environment,
}) => {
  /* On the narrowest phone, where the title of a form makes way for its button. */
  await page.setViewportSize({ width: 320, height: 640 });
  const { id } = await person.createAccount('Alpha');
  await page.goto('/sign-in');
  await person.openSession(page);
  const top = (of: Locator) => of.evaluate((el) => Math.round(el.getBoundingClientRect().top));

  const accounts = await hold(page, `${environment.api}/accounts`, 'GET');
  await page.goto(`/accounts/${id}/edit`);
  const plates = page.locator('[data-slot="skeleton-fields"]');
  await expect(plates).toBeVisible();
  await expect(page.getByTestId('form-submit')).toBeDisabled();
  await expect(page.locator('form')).toHaveCount(0);
  const first = await top(plates);
  accounts.answer();
  await expect(page.locator('form')).toBeVisible();
  await expect(plates).toHaveCount(0);
  expect(await top(page.locator('form'))).toBe(first);

  /* How many rates will come nobody knows: the button under them is not there to jump. */
  const rates = await hold(page, `${environment.api}/rates**`, 'GET');
  await page.evaluate(async () => {
    for (const { name } of await indexedDB.databases()) indexedDB.deleteDatabase(name!);
  });
  await page.goto('/settings/rates');
  await expect(page.locator('main [data-slot="skeleton-rows"]')).toBeVisible();
  await expect(page.getByTestId('rates-set-manual')).toHaveCount(0);
  rates.answer();
  await expect(page.getByTestId('rates-set-manual')).toBeVisible();
  await expect(page.locator('main [data-slot="skeleton"]')).toHaveCount(0);
});

for (const width of [390, 320])
  test(`the paydays on their way are as tall as the paydays, ${width} px`, async ({
    page,
    person,
    environment,
  }) => {
    await page.setViewportSize({ width, height: 844 });
    const { id } = await person.createAccount('Alpha');
    await person.api('PATCH', `/accounts/${id}`, { isSpending: true });
    await person.api('POST', `/accounts/${id}/balances`, { amount: '730.5' });
    const inDays = (days: number) => {
      const day = new Date();
      day.setDate(day.getDate() + days);
      return day.getDate();
    };
    await person.api('POST', '/income-sources', {
      name: 'Работа',
      grossAmount: '1638',
      currency: 'EUR',
      payDays: [inDays(6)],
      defaultAccountId: id,
    });
    await person.api('POST', '/expenses', {
      name: 'Аренда',
      currency: 'EUR',
      activeFrom: '2024-01-01',
      categoryName: 'Дом',
      amount: '950',
      period: 'monthly',
      billingDay: inDays(8),
      isEssential: true,
    });
    await page.goto('/sign-in');
    await person.openSession(page);
    const accounts = await hold(page, `${environment.api}/accounts`, 'GET');
    await page.goto('/');
    const waits = page.getByTestId('dash-calendar-loading');
    await expect(waits).toBeVisible();
    const [, tall] = await box(waits);
    accounts.answer();
    const card = page.getByTestId('dash-calendar');
    await expect(card.getByTestId('dash-daily')).toBeVisible();
    await expect(waits).toHaveCount(0);
    const [, real] = await box(card);
    expect(Math.abs(real! - tall!), `${tall} and ${real}`).toBeLessThanOrEqual(8);
  });

test('data that is here stays while newer is asked for, and it is said quietly', async ({
  page,
  person,
  environment,
}) => {
  await person.createAccount('Alpha');
  await page.goto('/sign-in');
  await person.openSession(page);
  await page.goto('/accounts');
  await expect(page.getByText('Alpha').first()).toBeVisible();
  await onDevice(page, 'Alpha');
  await page.goto('/settings');
  const accounts = await hold(page, `${environment.api}/accounts`, 'GET');
  await page.goto('/accounts');
  await expect(page.getByText('Alpha').first()).toBeVisible();
  await expect(page.locator('main [data-slot="skeleton"]')).toHaveCount(0);
  const mark = page.getByTestId('connection');
  await expect(mark).toHaveAttribute('data-mark', 'refreshing');
  await expect(mark).toHaveText('Обновляем…');
  accounts.answer();
  await expect(mark).not.toHaveAttribute('data-mark', 'refreshing');
  await expect(page.getByText('Alpha').first()).toBeVisible();
});

test('a retry reaches the sheet when the wait ends under the pointer', async ({
  page,
  person,
  environment,
}) => {
  const { id } = await person.createAccount('Alpha');
  await page.clock.install();
  await page.goto('/sign-in');
  await person.openSession(page);
  await page.goto(`/accounts/${id}`);
  await page.getByTestId('account-record').click();
  await page.locator('[data-slot="quick-action-amount"] input').fill('20');
  const confirm = page.locator('[data-slot="quick-action-confirm"]');
  const path = `/accounts/${id}/balances`;
  const url = environment.api + path;
  const server = await hold(page, url);
  await page.clock.pauseAt(Date.now() + 2_000);
  await confirm.click();
  await expect.poll(server.sent).toBe(1);
  await page.clock.fastForward(APPEARS + 1);
  await expect(confirm.locator(RINGS)).toBeVisible();
  server.answer({
    status: 400,
    json: { code: 'refused', message: '' },
    headers: { 'access-control-allow-origin': '*' },
  });
  await expect(confirm).toBeEnabled();
  await page.unroute(url);
  /* The button is already free. Only the minimum reading time of the ring remains. */
  const position = await confirm.boundingBox();
  await page.mouse.move(position!.x + position!.width / 2, position!.y + position!.height / 2);
  await page.mouse.down();
  await expect(confirm.locator(RINGS)).toBeVisible();
  await page.clock.fastForward(STAYS + 1);
  await expect(confirm.locator(RINGS)).toHaveCount(0);
  await page.mouse.up();
  await page.clock.resume();
  await expect(confirm).toHaveCount(0);
  expect(await count(person, path)).toBe(2);
});
