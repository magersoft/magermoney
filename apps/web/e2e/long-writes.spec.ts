import { DOUBLE_TAP_MS } from './support/double-tap';
import type { Page, Request, Route } from '@playwright/test';
import { expect, test, type Person } from './fixtures/local';
import { closed, deviceLock, lockScreen, PIN, seen, setPin, watch } from './support/device-lock';
import { pageClock } from './support/page-clock';
import { expectOnlyToast, toasts } from './support/toasts';

/**
 * A write the server takes and does not answer (TASK-165), in Chromium and WebKit
 * against the real API. The person is told of the wait and let go of the form, the
 * request is not cut off, and what counts in the end is the rows of the database.
 *
 * The waiting is passed on the page's clock; one scenario sits through it.
 */

/** `SLOW_AFTER`, `TELL_AFTER` and `LET_GO_AFTER`. */
const SLOW = 5_000;
const TOLD = 12_000;
const LET_GO = 45_000;
/** That it arrives is what counts, and not how fast the machine is. */
const ARRIVES = { timeout: 20_000 };

const WAITING = 'Сервер пока не ответил';
const HOLD_ON = 'Не закрывайте приложение и не нажимайте второй раз';
const MAYBE = /всё могло сохраниться/;
const KEPT = 'Сохранено на устройстве';
const LATE_SAVED = 'изменения сохранены';
const LATE_REFUSED = 'изменения не сохранены';

test.describe.configure({ mode: 'parallel', timeout: 90_000 });
test.use({ serviceWorkers: 'block' });

const field = (page: Page, id: string) => page.locator(`[data-testid="${id}"] input`);
const amount = (page: Page) => page.locator('[data-slot="quick-action-amount"] input');
const confirm = '[data-slot="quick-action-confirm"]';
/**
 * An account the page may run ahead of: `passTime` moves its clock and not the server's, so
 * a balance would be older than an account opened a moment ago, and asked about (ADR 0008).
 */
const yesterday = () => new Date(Date.now() - 86_400_000).toISOString();
const pass = (page: Page, ms: number) => page.evaluate((ms) => window.passTime(ms), ms);
/**
 * Time passes until the app says this, and no further. The clock runs while the server is
 * being waited for as well, so a fixed step may land where the words have come and gone.
 */
const passUntilSaid = async (page: Page, text: string) => {
  const said = toasts(page).filter({ hasText: text });
  for (let passed = 0; passed < LET_GO + 5000 && !(await said.count()); passed += 1000)
    await pass(page, 1000);
  await expectOnlyToast(page, text);
};
const count = async (person: Person, list: string) => {
  const body = await (await person.api('GET', list)).json();
  return (list === '/spends' ? body.items : body).length;
};

interface Way {
  what: string;
  /** What the app calls it once there is no form around it. */
  kind: string;
  /** Where it is sent; `:id` is the account. */
  to: string;
  button: string;
  /** Kept on the device once nobody waits for it. */
  queue?: true;
  fill: (page: Page, account: string) => Promise<void>;
}
const goal: Way = {
  what: 'a goal, on a form',
  kind: 'Цель',
  to: '/goals',
  button: '[data-testid="form-submit"]',
  async fill(page) {
    await page.goto('/goals/new');
    await field(page, 'goal-name').fill('Alpha');
    await field(page, 'goal-target').fill('500');
    await expect(page.getByTestId('goal-currency')).toContainText('EUR');
  },
};
const balance: Way = {
  what: 'a balance, on a sheet of the queue',
  kind: 'Остаток',
  to: '/accounts/:id/balances',
  button: confirm,
  queue: true,
  async fill(page, account) {
    await page.goto(`/accounts/${account}`);
    await page.getByTestId('account-record').click();
    await amount(page).fill('10');
  },
};
const purchase: Way = {
  what: 'a purchase on its sheet',
  kind: 'Трата',
  to: '/spends',
  queue: true,
  button: confirm,
  async fill(page) {
    await page.goto('/');
    await page.getByTestId('quick-add').click();
    await page.getByTestId('segment-spend').click();
    await amount(page).fill('10');
    await expect(page.getByTestId('spend-result')).toBeVisible();
    await page.waitForTimeout(DOUBLE_TAP_MS + 50);
  },
};
const month: Way = {
  what: 'a month, closed',
  kind: 'Закрытие месяца',
  to: '/snapshots',
  button: '[data-testid="close-submit"]',
  async fill(page) {
    await page.goto('/close');
    await page.getByTestId('close-next').click();
    await expect(page.getByTestId('close-submit')).toBeEnabled();
  },
};
const WAYS = [goal, balance, purchase, month];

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
    taken: () => expect.poll(() => speak.length + (arrives ? 0 : sent), ARRIVES).toBeGreaterThan(0),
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
  const { id } = await person.createAccount('Alpha', yesterday());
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
    await pass(page, SLOW - 1000);
    await expect(toasts(page)).toHaveCount(0);
    await pass(page, 2000);
    await expect(toasts(page)).toHaveCount(1);
    await expect(toasts(page)).toContainText('Сервер отвечает дольше обычного');
    await pass(page, TOLD - SLOW - 3000);
    await expect(toasts(page)).not.toContainText(WAITING);
    await pass(page, 2500);
    await expect(toasts(page)).toHaveCount(1);
    await expect(toasts(page)).toContainText(WAITING);
    await expect(toasts(page)).toContainText(HOLD_ON);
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
    await pass(page, 4000);
    await expect(page.getByText(WAITING)).toHaveCount(0);
    expect(server.cut).toHaveLength(0);
    expect(await rows()).toBe(1);

    if (way.queue) {
      await expect(save).toHaveCount(0);
      await expect(page.getByText(KEPT)).toBeVisible();
      // Sent again by itself, under its key, and then nothing is said to wait.
      server.hear();
      server.answer();
      await pass(page, 5000);
      await expect.poll(server.sent).toBe(2);
      await pass(page, LET_GO);
      await expect(page.getByText(KEPT)).toHaveCount(0);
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
  await expectOnlyToast(page, `${goal.kind}: ${LATE_SAVED}`);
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
  await expectOnlyToast(page, `${goal.kind}: ${LATE_REFUSED}`);
  expect(await rows()).toBe(0);
});

test('a sheet that was closed takes the words away, and the outcome is told all the same', async ({
  page,
  person,
  environment,
}) => {
  const { server, save, rows } = await begin({ page, person, api: environment.api }, purchase);
  await pass(page, TOLD + 1000);
  await expect(toasts(page)).toContainText(WAITING);
  await page.keyboard.press('Escape');
  await expect(save).toHaveCount(0);
  await expect(page.getByText(WAITING)).toHaveCount(0);
  await pass(page, LET_GO - TOLD);
  // The queued write still owns its original key after the sheet has left.
  await expect(toasts(page)).not.toContainText('ещё раз');
  server.hear();
  server.answer();
  await pass(page, 5000);
  await expect.poll(server.sent).toBe(2);
  expect(server.keys.size).toBe(1);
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
    await expect(toasts(page)).toContainText(`${way.kind}: ${LATE_SAVED}`);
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
  // The button of the form was up there, and a toast under the mouse waits for it to leave.
  await page.mouse.move(195, 700);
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

interface Held {
  body: Record<string, unknown> | null;
  /** The server does it now, and the page hears of it. */
  land: () => Promise<void>;
  answer: (answer: Parameters<Route['fulfill']>[0]) => Promise<void>;
}
/**
 * Any write, each by itself: `before` never reaches the server until it is let,
 * `taken` is done and not answered, `ok` goes through.
 */
async function gate(page: Page, api: string, how: (nth: number) => 'before' | 'taken' | 'ok') {
  const held: Held[] = [];
  let sent = 0;
  await page.context().route(
    (url) => url.href.startsWith(api),
    async (route) => {
      if (['GET', 'OPTIONS'].includes(route.request().method())) return route.fallback();
      const mode = how((sent += 1));
      if (mode === 'ok') return route.continue();
      const early = mode === 'taken' ? await route.fetch() : undefined;
      held.push({
        body: route.request().postDataJSON() as Held['body'],
        land: async () => route.fulfill({ response: early ?? (await route.fetch()) }),
        answer: (answer) => route.fulfill(answer),
      });
    },
  );
  return {
    held,
    sent: () => sent,
    /** So many are at the server, or on the way to it, with no answer. */
    silent: (n: number) => expect.poll(() => held.length, ARRIVES).toBe(n),
  };
}
const refusal = (status: number, code: string) => ({
  status,
  contentType: 'application/json',
  headers: { 'access-control-allow-origin': '*' },
  body: JSON.stringify({ code, message: 'No' }),
});
async function enter(page: Page, person: Person, to: string) {
  await pageClock(page);
  await page.goto('/sign-in');
  await person.openSession(page);
  await page.goto(to);
}
const made = async (person: Person, path: string, body: object) =>
  (await (await person.api('POST', path, body)).json()) as { id: string };
const read = async (person: Person, path: string) =>
  (await (await person.api('GET', path)).json()) as Record<string, unknown>[];
/** The balances of an account, newest first, without the one it was opened with. */
const balances = async (person: Person, id: string) =>
  (await read(person, `/accounts/${id}/balances`)).map(({ amount }) => Number(amount));
const aGoal = (person: Person) =>
  made(person, '/goals', { name: 'Alpha', targetAmount: '500', currency: 'USD' });

/** Long enough for the page to have said something about an answer it has just had. */
const nothingIsSaid = async (page: Page) => {
  await page.waitForTimeout(1000);
  await expect(toasts(page).filter({ hasText: /проверьте|не сохранен/i })).toHaveCount(0);
  await expect(page.getByRole('alertdialog')).toHaveCount(0);
  await expect(page.getByTestId('unsaved-notice')).toHaveCount(0);
};

test('an edit that lands after a newer one of the same person changes nothing (ADR 0031)', async ({
  page,
  person,
  environment,
}) => {
  const { id } = await aGoal(person);
  await enter(page, person, `/goals/${id}/edit`);
  const server = await gate(page, environment.api, (nth) => (nth === 1 ? 'before' : 'ok'));
  const target = field(page, 'goal-target');
  await target.fill('600');
  await page.getByTestId('form-submit').click();
  await server.silent(1);
  await pass(page, LET_GO + 1000);
  await expect(page.getByText(MAYBE)).toBeVisible();
  // The notice of the wait lies over the button until it has slid away.
  await expect(page.locator('[data-sonner-toast]')).toHaveCount(0);
  await target.fill('700');
  await page.getByTestId('form-submit').click();
  await expect(page.getByTestId('form-submit')).toHaveCount(0);
  await expect(page.locator('main')).toContainText('700,00');
  await server.held[0]!.land();
  await nothingIsSaid(page);
  await expect(page.locator('main')).toContainText('700,00');
  expect((await read(person, '/goals')).map((goal) => goal.targetAmount)).toEqual(['700']);
});

test('nor does one of the queue, which was repeated in between', async ({
  page,
  person,
  environment,
}) => {
  const { id } = await person.createAccount('Alpha', yesterday());
  const entry = await made(person, `/accounts/${id}/balances`, { amount: '100' });
  await enter(page, person, `/accounts/${id}`);
  const server = await gate(page, environment.api, (nth) => (nth === 1 ? 'before' : 'ok'));
  const edit = async (value: string) => {
    await page.locator(`[data-testid*="${entry.id}"]:visible`).first().click();
    await amount(page).fill(value);
    await page.locator(confirm).click();
  };
  await edit('200');
  await server.silent(1);
  await pass(page, LET_GO + 3000);
  await expect(page.locator(confirm)).toHaveCount(0);
  await expect.poll(async () => (await balances(person, id))[0], ARRIVES).toBe(200);
  await edit('300');
  await expect.poll(async () => (await balances(person, id))[0], ARRIVES).toBe(300);
  await expect(page.locator(confirm)).toHaveCount(0);
  await server.held[0]!.land();
  await nothingIsSaid(page);
  await expect(page.locator('main')).toContainText('300,00');
  expect((await balances(person, id))[0]).toBe(300);
});

test('a write behind a silent one is let go of at once, and both are written in their order', async ({
  page,
  person,
  environment,
}) => {
  const { id } = await person.createAccount('Alpha', yesterday());
  const before = await balances(person, id);
  await enter(page, person, `/accounts/${id}`);
  let silent = true;
  const server = await gate(page, environment.api, () => (silent ? 'before' : 'ok'));
  const record = async (value: string) => {
    await page.getByTestId('account-record').click();
    await amount(page).fill(value);
    await page.locator(confirm).click();
  };
  await record('10');
  await server.silent(1);
  await pass(page, LET_GO + 1000);
  await expect(page.locator(confirm)).toHaveCount(0);
  await record('20');
  await expect(page.locator(confirm)).toHaveCount(0);
  await expect(toasts(page).filter({ hasText: KEPT }).filter({ hasText: '20,00' })).toBeVisible();
  // Stored, and not sent ahead of the first.
  expect(await balances(person, id)).toEqual(before);
  silent = false;
  await pass(page, LET_GO + 5000);
  await expect.poll(() => balances(person, id)).toEqual([20, 10, ...before]);
  await expect(page.getByTestId('unsaved-notice')).toHaveCount(0);
});

test('a round over old balances goes on past a silent server', async ({
  page,
  person,
  environment,
}) => {
  const old = async (name: string, days: number) => {
    const recordedAt = new Date(Date.now() - days * 86_400_000).toISOString();
    const account = await made(person, '/accounts', {
      name,
      bank: 'T',
      country: 'PT',
      currency: 'USD',
      kind: 'bank_account',
      openingBalance: { amount: '100', recordedAt },
    });
    await person.cameAt(account.id, recordedAt);
    return account;
  };
  const first = await old('Cold', 90);
  const second = await old('Deposit', 60);
  await old('Cash', 30);
  await enter(page, person, '/');
  await page.getByTestId('old-balances').click();
  await page.getByTestId(`old-balance-${first.id}`).click();
  const whose = page.getByTestId('balance-of');
  await expect(whose).toHaveText('Cold');
  let silent = true;
  const server = await gate(page, environment.api, () => (silent ? 'before' : 'ok'));
  // Between two accounts a tap is let go: it may have been meant for the one before.
  const write = async (value: string) => {
    await page.waitForTimeout(500);
    await pass(page, 600);
    await amount(page).fill(value);
    await page.locator(confirm).click();
  };
  await write('11');
  await server.silent(1);
  await pass(page, LET_GO + 1000);
  await expect(whose).toHaveText('Deposit');
  await expect(page.getByTestId('recorded-line')).toContainText('ждёт связи');
  await write('22');
  await expect(whose).toHaveText('Cash');
  silent = false;
  await pass(page, LET_GO + 5000);
  await expect.poll(() => balances(person, second.id)).toEqual([22, 100]);
  expect(await balances(person, first.id)).toEqual([11, 100]);
  await expect(page.getByTestId('recorded-line')).not.toContainText('ждёт связи');
});

test('what may be saved already is not called refused in the list, and is written once', async ({
  page,
  person,
  environment,
}) => {
  const { id } = await person.createAccount('Alpha', yesterday());
  const before = await balances(person, id);
  await enter(page, person, `/accounts/${id}`);
  let silent = true;
  const server = await gate(page, environment.api, () => (silent ? 'taken' : 'ok'));
  await page.getByTestId('account-record').click();
  await amount(page).fill('10');
  await page.locator(confirm).click();
  for (let tries = 1; tries <= 4; tries++) {
    await server.silent(tries);
    await pass(page, LET_GO + 1000);
    await page.waitForTimeout(200);
    await pass(page, 4000);
  }
  await page.getByTestId('unsaved-notice').click();
  const list = page.getByTestId('unsaved-sheet');
  await expect(list).toContainText('мог её уже сохранить');
  await expect(list).not.toContainText('без связи');
  await expect(list).not.toContainText('не принял');
  silent = false;
  await list.getByRole('button', { name: 'Повторить' }).click();
  await expect(list).toHaveCount(0);
  expect(await balances(person, id)).toEqual([10, ...before]);
});

test('of two answers behind the lock none is lost, the refusal least of all', async ({
  page,
  person,
  environment,
}) => {
  await person.createAccount('Alpha');
  await enter(page, person, '/goals/new');
  await setPin(page);
  await closed(page);
  expect(await deviceLock(page, 'unlock', PIN)).toBe('ok');
  await expect(lockScreen(page)).toHaveCount(0);
  const server = await gate(page, environment.api, (nth) => (nth === 1 ? 'before' : 'taken'));
  for (const nth of [1, 2]) {
    await field(page, 'goal-name').fill(`Alpha ${nth}`);
    await field(page, 'goal-target').fill('500');
    await expect(page.getByTestId('goal-currency')).toContainText('EUR');
    await page.getByTestId('form-submit').click();
    await server.silent(nth);
    await pass(page, LET_GO + 1000);
    await expect(page.getByText(MAYBE)).toBeVisible();
    if (nth === 2) break;
    await page.locator('a[href="/goals"]:visible').first().click();
    await page.getByTestId('form-leave').click();
    await page.locator('a[href="/goals/new"]:visible').first().click();
  }
  await deviceLock(page, 'lockNow');
  await closed(page);
  await server.held[0]!.answer(refusal(500, 'INTERNAL'));
  await page.waitForTimeout(300);
  await server.held[1]!.land();
  await page.waitForTimeout(500);
  expect(await deviceLock(page, 'unlock', PIN)).toBe('ok');
  await expect(lockScreen(page)).toHaveCount(0);
  await expectOnlyToast(page, LATE_SAVED);
  await expect(toasts(page)).toContainText(`Цель: ${LATE_REFUSED}. На сервере случилась ошибка`);
  await expect(toasts(page)).toContainText(`Цель: ${LATE_SAVED}`);
  // Neither its data to check, nor what the goals are called.
  await expect(toasts(page)).not.toContainText('Проверьте данные');
  await expect(toasts(page)).not.toContainText('Alpha');
  expect((await read(person, '/goals')).map(({ name }) => name)).toEqual(['Alpha 2']);
});

test('a deletion answered late is told as a deletion, and the screen of the record closes', async ({
  page,
  person,
  environment,
}) => {
  const { id } = await aGoal(person);
  await enter(page, person, `/goals/${id}`);
  const server = await gate(page, environment.api, () => 'taken');
  await page.getByTestId('goal-delete').click();
  await page.getByRole('alertdialog').getByRole('button').last().click();
  await server.silent(1);
  await passUntilSaid(page, 'не знаем, удалена ли');
  await expect(page).toHaveURL(new RegExp(id));
  await server.held[0]!.land();
  await expect(page).toHaveURL(/\/goals$/);
  await expectOnlyToast(page, 'Цель: запись удалена');
  expect((await read(person, '/goals')).filter((goal) => !goal.archivedAt)).toEqual([]);
});
