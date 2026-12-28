import type { Page, Request, Route } from '@playwright/test';
import { expect, test, type Person } from './fixtures/local';
import { closed, deviceLock, lockScreen, PIN, seen, setPin, watch } from './support/device-lock';
import { pageClock } from './support/page-clock';

/**
 * A write the server takes and does not answer (TASK-165), in Chromium and WebKit
 * against the real API. The person is told of the wait and let go of the form, the
 * request is not cut off, and what counts in the end is the rows of the database.
 *
 * The waiting is passed on the page's clock; one scenario sits through it.
 */

/** `TELL_AFTER` and `LET_GO_AFTER`. */
const TOLD = 12_000;
const LET_GO = 45_000;

const WAITING = 'Сервер пока не ответил';
const NOT_LOST = 'Ничего не потеряно, второй раз нажимать не нужно';
const MAYBE = /изменения могли сохраниться/;
const KEPT = 'Сохранено на устройстве';
const LATE_SAVED = 'Сервер ответил: изменения сохранены';
const LATE_REFUSED = 'Сервер ответил: изменения не сохранены';

test.describe.configure({ mode: 'parallel', timeout: 90_000 });
test.use({ serviceWorkers: 'block' });

const field = (page: Page, id: string) => page.locator(`[data-testid="${id}"] input`);
const amount = (page: Page) => page.locator('[data-slot="quick-action-amount"] input');
const confirm = '[data-slot="quick-action-confirm"]';
const pass = (page: Page, ms: number) => page.evaluate((ms) => window.passTime(ms), ms);
const toasts = (page: Page) => page.locator('[data-sonner-toast]:not([data-removed="true"])');
const count = async (person: Person, list: string) =>
  ((await (await person.api('GET', list)).json()) as unknown[]).length;

interface Way {
  what: string;
  /** Where it is sent; `:id` is the account. */
  to: string;
  button: string;
  /** Kept on the device once nobody waits for it. */
  queue?: true;
  fill: (page: Page, account: string) => Promise<void>;
}
const goal: Way = {
  what: 'a goal, on a form',
  to: '/goals',
  button: '[data-testid="form-submit"]',
  async fill(page) {
    await page.goto('/goals/new');
    await field(page, 'goal-name').fill('Alpha');
    await field(page, 'goal-target').fill('500');
    await expect(page.getByTestId('goal-currency')).not.toContainText('Выбрать');
  },
};
const balance: Way = {
  what: 'a balance, on a sheet of the queue',
  to: '/accounts/:id/balances',
  button: confirm,
  queue: true,
  async fill(page, account) {
    await page.goto(`/accounts/${account}`);
    await page.getByTestId('account-record').click();
    await amount(page).fill('10');
  },
};
const expense: Way = {
  what: 'an expense, on a sheet of its own',
  to: '/expenses',
  button: confirm,
  async fill(page) {
    await page.goto('/');
    await page.getByTestId('quick-add').click();
    await page.getByTestId('segment-expense').click();
    await field(page, 'expense-name').fill('Alpha');
    await field(page, 'expense-category').fill('Beta');
    await amount(page).fill('10');
  },
};
const month: Way = {
  what: 'a month, closed',
  to: '/snapshots',
  button: '[data-testid="close-submit"]',
  async fill(page) {
    await page.goto('/close');
    await page.getByTestId('close-next').click();
    await expect(page.getByTestId('close-submit')).toBeEnabled();
  },
};
const WAYS = [goal, balance, expense, month];

/** The server does what it is asked for and says nothing until it is let, unless `arrives` is false. */
async function silence(page: Page, url: string, { arrives = true } = {}) {
  const keys = new Set<string | undefined>();
  const cut: Request[] = [];
  const speak: ((answer?: Parameters<Route['fulfill']>[0]) => void)[] = [];
  let silent = true;
  let sent = 0;
  page.on('requestfailed', (request) => {
    if (request.method() === 'POST' && request.url() === url) cut.push(request);
  });
  await page.route(url, async (route) => {
    if (route.request().method() !== 'POST') return route.fallback();
    sent += 1;
    keys.add(route.request().headers()['idempotency-key']);
    if (!silent) return route.continue();
    const response = arrives ? await route.fetch() : undefined;
    const answer = await new Promise<Parameters<Route['fulfill']>[0]>((resolve) =>
      speak.push(resolve),
    );
    // The page may have gone by now.
    await (
      answer ? route.fulfill(answer) : response ? route.fulfill({ response }) : route.continue()
    ).catch(() => undefined);
  });
  return {
    keys,
    cut,
    sent: () => sent,
    /** The first try, at the server and with no answer. */
    taken: () => expect.poll(() => speak.length + (arrives ? 0 : sent)).toBeGreaterThan(0),
    answer: (answer?: Parameters<Route['fulfill']>[0]) => speak[0]!(answer),
    /** From here on it answers at once. */
    hear: () => (silent = false),
  };
}

async function begin(
  { page, person, api }: { page: Page; person: Person; api: string },
  way: Way,
  {
    arrives = true,
    realTime = false,
    ready,
  }: { arrives?: boolean; realTime?: boolean; ready?: () => Promise<unknown> } = {},
) {
  if (!realTime) await pageClock(page);
  const { id } = await person.createAccount('Alpha');
  const list = way.to.replace(':id', id);
  const before = await count(person, list);
  await page.goto('/sign-in');
  await person.openSession(page);
  await way.fill(page, id);
  await ready?.();
  const server = await silence(page, api + list, { arrives });
  const save = page.locator(way.button);
  await save.click();
  await server.taken();
  return { server, save, rows: async () => (await count(person, list)) - before, id };
}

for (const way of WAYS) {
  test(`${way.what}: the wait is told of, and pressing again writes nothing`, async ({
    page,
    person,
    environment,
  }) => {
    const { server, save, rows } = await begin({ page, person, api: environment.api }, way);
    await pass(page, TOLD - 2000);
    await expect(toasts(page)).toHaveCount(0);
    await pass(page, 2500);
    await expect(toasts(page)).toHaveCount(1);
    await expect(toasts(page)).toContainText(WAITING);
    await expect(toasts(page)).toContainText(NOT_LOST);
    await expect(page.getByRole('alert')).toHaveCount(0);

    for (let i = 0; i < 3; i++) await save.evaluate((el: HTMLElement) => el.click());
    await pass(page, 20_000);
    await expect(toasts(page)).toContainText(WAITING);
    expect(server.sent()).toBe(1);

    server.hear();
    server.answer();
    await expect(save).toHaveCount(0);
    await expect(page.getByText(WAITING)).toHaveCount(0);
    expect(await rows()).toBe(1);
    expect(server.sent()).toBe(1);
  });

  test(`${way.what}: a silent server lets go of it, and there is one record in the end`, async ({
    page,
    person,
    environment,
  }) => {
    const { server, save, rows } = await begin({ page, person, api: environment.api }, way);
    await pass(page, LET_GO - 3000);
    await expect(toasts(page)).toContainText(WAITING);
    if (way.queue) server.hear();
    await pass(page, 4000);
    await expect(page.getByText(WAITING)).toHaveCount(0);
    expect(server.cut).toHaveLength(0);
    expect(await rows()).toBe(1);

    if (way.queue) {
      await expect(save).toHaveCount(0);
      await expect(page.getByText(KEPT)).toBeVisible();
      // Sent again by itself, under its key.
      await pass(page, 5000);
      await expect.poll(server.sent).toBe(2);
    } else {
      await expect(page.getByText(MAYBE)).toBeVisible();
      await expect(save).toBeEnabled();
      await pass(page, 20_000);
      expect(server.sent()).toBe(1);
      server.hear();
      await save.click();
      await expect(save).toHaveCount(0);
      expect(server.sent()).toBe(2);
    }
    await page.waitForTimeout(1000);
    expect(await rows()).toBe(1);
    expect(server.keys.size).toBe(1);
    await expect(page.getByText('Не сохранил')).toHaveCount(0);
  });
}

test('on real clocks the words come in twelve seconds and the way out in forty-five', async ({
  page,
  person,
  environment,
}) => {
  const { save, rows } = await begin({ page, person, api: environment.api }, goal, {
    realTime: true,
  });
  const from = Date.now();
  await expect(toasts(page)).toContainText(WAITING, { timeout: TOLD + 4000 });
  expect(Date.now() - from).toBeGreaterThan(TOLD - 2000);
  await expect(page.getByText(MAYBE)).toBeVisible({ timeout: LET_GO });
  expect(Date.now() - from).toBeGreaterThan(LET_GO - 2000);
  expect(Date.now() - from).toBeLessThan(LET_GO + 6000);
  await expect(save).toBeEnabled();
  expect(await rows()).toBe(1);
});

test('an answer that comes after the form was let go of is told: saved', async ({
  page,
  person,
  environment,
}) => {
  const { server, rows } = await begin({ page, person, api: environment.api }, goal);
  await pass(page, LET_GO + 1000);
  await expect(page.getByText(MAYBE)).toBeVisible();
  server.answer();
  await expect(toasts(page)).toContainText(LATE_SAVED);
  expect(await rows()).toBe(1);
});

test('an answer that comes after the form was let go of is told: refused', async ({
  page,
  person,
  environment,
}) => {
  const { server, rows } = await begin({ page, person, api: environment.api }, goal, {
    arrives: false,
  });
  await pass(page, LET_GO + 1000);
  await expect(page.getByText(MAYBE)).toBeVisible();
  server.answer({
    status: 400,
    contentType: 'application/json',
    headers: { 'access-control-allow-origin': '*' },
    body: JSON.stringify({ code: 'VALIDATION', message: 'No' }),
  });
  await expect(toasts(page)).toContainText(LATE_REFUSED);
  expect(await rows()).toBe(0);
});

test('a sheet that was closed takes the words away, and the outcome is told all the same', async ({
  page,
  person,
  environment,
}) => {
  const { server, save, rows } = await begin({ page, person, api: environment.api }, expense);
  await pass(page, TOLD + 1000);
  await expect(toasts(page)).toContainText(WAITING);
  await page.keyboard.press('Escape');
  await expect(save).toHaveCount(0);
  await expect(page.getByText(WAITING)).toHaveCount(0);
  await pass(page, LET_GO - TOLD);
  await expect(page.getByText(MAYBE)).toBeVisible();
  server.answer();
  await expect(page.getByText(LATE_SAVED)).toBeVisible();
  expect(await rows()).toBe(1);
});

for (const way of [goal, month])
  test(`${way.what}: left before the answer, it is told where the person is`, async ({
    page,
    person,
    environment,
  }) => {
    const { server, rows } = await begin({ page, person, api: environment.api }, way);
    await page.locator('a[href="/accounts"]:visible').first().click();
    if (way === goal) {
      await expect(page.getByRole('alertdialog')).toContainText('скажем, сохранилось ли оно');
      await page.getByTestId('form-leave').click();
    }
    await expect(page).toHaveURL(/\/accounts/);
    await pass(page, TOLD + 2000);
    await expect(page.getByText(WAITING)).toHaveCount(0);
    server.answer();
    await expect(toasts(page)).toContainText(LATE_SAVED);
    await expect(page).toHaveURL(/\/accounts/);
    expect(await rows()).toBe(1);
  });

test('a page out of sight is not a person waiting', async ({ page, person, environment }) => {
  const { server, save, rows } = await begin({ page, person, api: environment.api }, goal);
  const show = (visible: boolean) =>
    page.evaluate((visible) => {
      Object.defineProperty(document, 'hidden', { configurable: true, value: !visible });
    }, visible);
  await show(false);
  await pass(page, LET_GO * 2);
  await expect(toasts(page)).toHaveCount(0);
  await expect(page.getByRole('alert')).toHaveCount(0);
  await show(true);
  await pass(page, TOLD + 1000);
  await expect(toasts(page)).toContainText(WAITING);
  server.answer();
  await expect(save).toHaveCount(0);
  expect(await rows()).toBe(1);
});

test('behind the lock nothing is said, and the outcome waits for it to open', async ({
  page,
  person,
  environment,
}) => {
  await watch(page, [WAITING, MAYBE.source, LATE_SAVED]);
  const { server, rows } = await begin({ page, person, api: environment.api }, goal, {
    ready: async () => {
      await setPin(page);
      await closed(page);
      expect(await deviceLock(page, 'unlock', PIN)).toBe('ok');
      await expect(lockScreen(page)).toHaveCount(0);
    },
  });
  await deviceLock(page, 'lockNow');
  await closed(page);
  await page.evaluate(() => (window as unknown as { seen: Set<string> }).seen.clear());
  await pass(page, LET_GO + 1000);
  server.answer();
  await page.waitForTimeout(1000);
  // Longer than words that nobody has seen would have stayed.
  await pass(page, 15_000);
  expect(await seen(page)).toEqual([]);
  await expect.poll(() => deviceLock(page, 'unlock', PIN)).toBe('ok');
  await expect(lockScreen(page)).toHaveCount(0);
  await expect(toasts(page)).toContainText(LATE_SAVED);
  expect(await rows()).toBe(1);
});

test('the next person hears nothing of a write made before them', async ({
  page,
  person,
  twin,
  environment,
}) => {
  await twin.createAccount('Beta');
  const { server, rows } = await begin({ page, person, api: environment.api }, goal);
  await pass(page, TOLD + 1000);
  await expect(toasts(page)).toContainText(WAITING);
  const key = await page.evaluate(() =>
    Object.keys(localStorage).find((k) => /auth-token$/.test(k))!,
  );
  await page.evaluate(
    ([key, session]) => {
      localStorage.setItem(key!, session!);
      const channel = new BroadcastChannel(key!);
      channel.postMessage({ event: 'SIGNED_IN', session: JSON.parse(session!) });
      channel.close();
    },
    [key, JSON.stringify(await twin.session())],
  );
  await expect(page.getByTestId('form-submit')).toHaveCount(0);
  await expect(page.getByText(WAITING)).toHaveCount(0);
  await pass(page, LET_GO);
  server.answer();
  await page.waitForTimeout(1000);
  // Only that there was one, for them to look into: that is said of any write left behind.
  await expect(toasts(page)).toHaveCount(1);
  await expect(toasts(page)).toContainText('запись прежнего аккаунта');
  expect(await rows()).toBe(1);
  expect(await count(twin, '/goals')).toBe(0);
});

test('a write kept on the device outlives the app, and goes out once', async ({
  page,
  person,
  environment,
}) => {
  const { server, save, rows, id } = await begin({ page, person, api: environment.api }, balance, {
    arrives: false,
  });
  await pass(page, LET_GO + 1000);
  await expect(page.getByText(KEPT)).toBeVisible();
  await expect(save).toHaveCount(0);
  expect(await rows()).toBe(0);
  // Written to the device within a second.
  await page.waitForTimeout(1500);
  const next = await page.context().newPage();
  await page.close();
  const posts: (string | undefined)[] = [];
  next.on('request', (request) => {
    if (request.method() === 'POST' && request.url().endsWith('/balances'))
      posts.push(request.headers()['idempotency-key']);
  });
  await next.goto(`/accounts/${id}`);
  await expect.poll(rows).toBe(1);
  await next.reload();
  await expect(next.getByTestId('account-record')).toBeVisible();
  await next.waitForTimeout(1000);
  expect(await rows()).toBe(1);
  expect([...new Set(posts)]).toEqual([...server.keys]);
});
