import type { Page } from '@playwright/test';
import { expect, test, type Person } from './fixtures/local';

/**
 * One save, one record (TASK-152), in Chromium and WebKit against the real API:
 * a button pressed over and over until its screen is gone, and an answer that is
 * lost after the server has written the record.
 */

/**
 * How long until the outcome of a lost answer is told: four tries. `loseAnswers` cuts
 * the 7 s of pauses between them short, but a pause it misses stays whole, and on a
 * loaded machine a try alone takes two seconds: 15.4 s in all.
 */
const ANSWERED = 30_000;
test.describe.configure({ timeout: 90_000 });

const field = (page: Page, id: string) => page.locator(`[data-testid="${id}"] input`);

const SCREENS: {
  what: string;
  at: string;
  /** What is written, and how many of each. */
  lists: Record<string, number>;
  button: string;
  fill: (page: Page) => Promise<void>;
}[] = [
  {
    what: 'a goal',
    at: '/goals/new',
    lists: { '/goals': 1 },
    button: '[data-testid="form-submit"]',
    async fill(page) {
      await field(page, 'goal-name').fill('Alpha');
      await field(page, 'goal-target').fill('500');
      /* The person's own comes with their profile; pressed before it, the form asks for one. */
      await expect(page.getByTestId('goal-currency')).toContainText('EUR');
    },
  },
  {
    what: 'an income source',
    at: '/plan/income/new',
    lists: { '/income-sources': 1 },
    button: '[data-testid="form-submit"]',
    fill: (page) => field(page, 'source-name').fill('Alpha'),
  },
  {
    what: 'a budget',
    at: '/plan/budgets/new',
    lists: { '/budgets': 1 },
    button: '[data-testid="form-submit"]',
    async fill(page) {
      await page.getByTestId('budget-chip-groceries').click();
      await field(page, 'budget-limit').fill('300');
    },
  },
  {
    what: 'an inflow from a new source',
    at: '/',
    lists: { '/income-sources': 1, '/inflows': 1 },
    button: '[data-slot="quick-action-confirm"]',
    async fill(page) {
      await page.getByTestId('quick-add').click();
      await page.getByTestId('segment-inflow').click();
      await expect(page.getByTestId('inflow-form')).toBeVisible();
      await page.locator('[data-testid="inflow-source"] select').selectOption('__new__');
      await field(page, 'inflow-new-name').fill('Alpha');
      await page.locator('[data-slot="quick-action-amount"] input').fill('10');
    },
  },
];

const count = async (person: Person, list: string) =>
  ((await (await person.api('GET', list)).json()) as unknown[]).length;
async function enter(page: Page, person: Person, at: string) {
  await page.goto('/sign-in');
  await person.openSession(page);
  await page.goto(at);
}

test.use({ serviceWorkers: 'block' });

for (const { what, at, lists, button, fill } of SCREENS)
  test(`a button pressed until its screen is gone writes ${what} once`, async ({
    page,
    person,
    environment,
  }) => {
    /* Without one, Home is the first run. */
    await person.createAccount('Alpha');
    await enter(page, person, at);
    await fill(page);
    let writes = 0;
    page.on('request', (r) => {
      if (r.method() === 'POST' && r.url().startsWith(environment.api)) writes += 1;
    });
    await page.evaluate((selector) => {
      const every = setInterval(() => {
        const found = document.querySelector<HTMLElement>(selector);
        if (found) found.click();
        else clearInterval(every);
      }, 1);
    }, button);
    await expect(page.locator(button)).toHaveCount(0);
    await page.waitForLoadState('networkidle');

    for (const [list, rows] of Object.entries(lists)) expect(await count(person, list)).toBe(rows);
    expect(writes).toBe(Object.values(lists).reduce((a, b) => a + b));
  });

/**
 * The server writes the record and the page never hears of it: every try but the last.
 * The tries are all made; only the pauses between them, 1, 2 and 4 seconds, are cut short.
 */
async function loseAnswers(page: Page, api: string, path: string) {
  await page.evaluate(() => {
    const later = window.setTimeout;
    let pause = 1000;
    window.setTimeout = ((run: TimerHandler, ms?: number, ...rest: unknown[]) => {
      if (ms !== pause) return later(run, ms, ...rest);
      pause = pause === 4000 ? 1000 : pause * 2;
      return later(run, 50, ...rest);
    }) as typeof setTimeout;
  });
  let lost = 0;
  const keys = new Set<string | undefined>();
  let deaf = true;
  await page.route(`${api}${path}`, async (route) => {
    if (route.request().method() !== 'POST') return route.fallback();
    keys.add(route.request().headers()['idempotency-key']);
    if (!deaf) return route.fallback();
    lost += 1;
    await route.fetch();
    await route.abort('connectionfailed');
  });
  return { keys, lost: () => lost, hear: () => (deaf = false) };
}
const MAYBE = /изменения могли сохраниться|changes may have been saved/;

test('a goal whose answer was lost is not called unsaved, and the repeat leaves one', async ({
  page,
  person,
  environment,
}) => {
  await enter(page, person, '/goals/new');
  await SCREENS[0]!.fill(page);
  const answers = await loseAnswers(page, environment.api, '/goals');
  await page.getByTestId('form-submit').click();
  await expect(page.getByTestId('form-words').getByRole('alert')).toHaveText(MAYBE, {
    timeout: ANSWERED,
  });
  expect(answers.lost()).toBeGreaterThan(0);
  expect(await count(person, '/goals')).toBe(1);

  answers.hear();
  await page.getByTestId('form-submit').click();
  await expect(page.getByTestId('form-submit')).toHaveCount(0);
  expect(await count(person, '/goals')).toBe(1);
  expect(answers.keys.size).toBe(1);
});

test('a balance whose answer was lost is not called unsaved, and the repeat leaves one', async ({
  page,
  person,
  environment,
}) => {
  const { id } = await person.createAccount('Alpha');
  const balances = `/accounts/${id}/balances`;
  const before = await count(person, balances);
  await enter(page, person, `/accounts/${id}`);
  await page.getByTestId('account-record').click();
  await page.locator('[data-slot="quick-action-amount"] input').fill('10');
  const answers = await loseAnswers(page, environment.api, balances);
  const save = page.locator('[data-slot="quick-action-confirm"]');
  await save.click();
  await expect(page.getByText(MAYBE)).toBeVisible({ timeout: ANSWERED });
  expect(await count(person, balances)).toBe(before + 1);

  answers.hear();
  await save.click();
  await expect(save).toHaveCount(0);
  expect(await count(person, balances)).toBe(before + 1);
  expect(answers.keys.size).toBe(1);
});

test('a goal changed after a lost answer is asked about, not written twice by itself', async ({
  page,
  person,
  environment,
}) => {
  await enter(page, person, '/goals/new');
  await SCREENS[0]!.fill(page);
  const answers = await loseAnswers(page, environment.api, '/goals');
  const save = page.getByTestId('form-submit');
  await save.click();
  await expect(page.getByTestId('form-words').getByRole('alert')).toHaveText(MAYBE, {
    timeout: ANSWERED,
  });
  answers.hear();
  await field(page, 'goal-target').fill('600');

  const question = page.getByTestId('saved-before');
  for (let i = 0; i < 2; i++) {
    await save.click();
    await expect(question).toBeVisible();
    await expect(page.getByTestId('saved-before-back')).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(question).toBeHidden();
    await expect(save).toBeFocused();
  }
  expect(await count(person, '/goals')).toBe(1);

  await save.click();
  await page.getByTestId('saved-before-open').click();
  await expect(page).toHaveURL(/\/goals\/[0-9a-f-]+\/edit$/);
  await expect(field(page, 'goal-target')).toHaveValue(/^500/);
  expect(await count(person, '/goals')).toBe(1);
});

test('one more balance after a lost answer is written only when it is asked for', async ({
  page,
  person,
  environment,
}) => {
  const { id } = await person.createAccount('Alpha');
  const balances = `/accounts/${id}/balances`;
  const before = await count(person, balances);
  await enter(page, person, `/accounts/${id}`);
  await page.getByTestId('account-record').click();
  const amount = page.locator('[data-slot="quick-action-amount"] input');
  await amount.fill('10');
  const answers = await loseAnswers(page, environment.api, balances);
  const save = page.locator('[data-slot="quick-action-confirm"]');
  await save.click();
  await expect(page.getByText(MAYBE)).toBeVisible({ timeout: ANSWERED });
  answers.hear();
  await amount.fill('20');
  await save.click();
  await expect(page.getByTestId('saved-before')).toBeVisible();
  expect(await count(person, balances)).toBe(before + 1);

  await page.getByTestId('saved-before-another').click();
  await expect(save).toHaveCount(0);
  expect(await count(person, balances)).toBe(before + 2);
  expect(answers.keys.size).toBe(2);
});

/*
 * After the review: the key outlives the sheet it was made in, and a repeat is
 * the request it was the first time. What counts is the rows of the database.
 */
const amountOf = (page: Page) => page.locator('[data-slot="quick-action-amount"] input');
const confirmOf = (page: Page) => page.locator('[data-slot="quick-action-confirm"]');
const newExpense = async (page: Page) => {
  await field(page, 'expense-name').fill('Alpha');
  await field(page, 'expense-category').fill('Beta');
};
interface Kind {
  name: 'balance' | 'transfer' | 'inflow' | 'expense';
  /** Where it is sent, and the list it is counted in. */
  list: (accounts: string[]) => string;
  /** The rows there before anything is written: an account opens with a balance. */
  before: number;
  fill: (page: Page, accounts: string[]) => Promise<void>;
}
const KINDS: Kind[] = [
  {
    name: 'balance',
    list: ([id]) => `/accounts/${id}/balances`,
    before: 1,
    fill: (page, [id]) => page.getByTestId(`balance-pick-${id}`).click(),
  },
  {
    name: 'transfer',
    list: () => '/transfers',
    before: 0,
    async fill(page, [from, to]) {
      await page.locator('[data-testid="transfer-from"] select').selectOption(from!);
      await page.locator('[data-testid="transfer-to"] select').selectOption(to!);
    },
  },
  {
    name: 'inflow',
    list: () => '/inflows',
    before: 0,
    async fill(page) {
      await page.locator('[data-testid="inflow-source"] select').selectOption('__new__');
      await field(page, 'inflow-new-name').fill('Alpha');
    },
  },
  { name: 'expense', list: () => '/expenses', before: 0, fill: newExpense },
];
async function write(page: Page, kind: Kind, accounts: string[], amount = '10') {
  /* From the keyboard: Safari does not focus a button that was pressed, and there is nowhere to come back to. */
  await page.getByTestId('quick-add').focus();
  await page.keyboard.press('Enter');
  await page.getByTestId(`segment-${kind.name}`).click();
  await expect(page.getByTestId(`${kind.name}-form`)).toBeVisible();
  await kind.fill(page, accounts);
  await amountOf(page).fill(amount);
}
const twoAccounts = async (person: Person) => [
  (await person.createAccount('Alpha')).id,
  (await person.createAccount('Beta')).id,
];

for (const kind of KINDS)
  test(`the «+» opened again after a lost answer writes the same ${kind.name} only when asked to`, async ({
    page,
    person,
    environment,
  }) => {
    const accounts = await twoAccounts(person);
    const list = kind.list(accounts);
    await enter(page, person, '/');
    await write(page, kind, accounts);
    const answers = await loseAnswers(page, environment.api, list);
    await confirmOf(page).click();
    await expect(page.getByText(MAYBE)).toBeVisible({ timeout: ANSWERED });
    expect(await count(person, list)).toBe(kind.before + 1);

    answers.hear();
    await page.keyboard.press('Escape');
    await expect(confirmOf(page)).toHaveCount(0);
    await write(page, kind, accounts);
    await confirmOf(page).click();
    const question = page.getByTestId('saved-before');
    await expect(question).toContainText('с такими же данными');
    expect(await count(person, list)).toBe(kind.before + 1);
    expect(answers.keys.size).toBe(1);

    await page.getByTestId('saved-before-another').click();
    await expect(confirmOf(page)).toHaveCount(0);
    expect(await count(person, list)).toBe(kind.before + 2);
    if (kind.name === 'inflow') expect(await count(person, '/income-sources')).toBe(1);
    await expect(page.getByTestId('quick-add')).toBeFocused();
  });

for (const { where, at, fill, press } of [
  {
    where: 'the sheet',
    at: '/',
    fill: (page: Page) => write(page, KINDS[3]!, []),
    press: confirmOf,
  },
  {
    where: 'its screen',
    at: '/plan/expenses/new',
    async fill(page: Page) {
      await newExpense(page);
      await field(page, 'expense-amount').fill('10');
    },
    press: (page: Page) => page.getByTestId('form-submit'),
  },
])
  test(`an expense in a new category sent again from ${where} is the same request`, async ({
    page,
    person,
    environment,
  }) => {
    await person.createAccount('Alpha');
    await enter(page, person, at);
    await fill(page);
    const answers = await loseAnswers(page, environment.api, '/expenses');
    await press(page).click();
    await expect(page.getByText(MAYBE)).toBeVisible({ timeout: ANSWERED });
    answers.hear();
    await press(page).click();
    await expect(press(page)).toHaveCount(0);
    await expect(page.getByTestId('saved-before')).toHaveCount(0);
    expect(await count(person, '/expenses')).toBe(1);
    expect(await count(person, '/expense-categories')).toBe(1);
    expect(answers.keys.size).toBe(1);
  });

test('a goal of the first run whose answer was lost is written once', async ({
  page,
  person,
  environment,
}) => {
  await person.api('GET', '/me');
  await enter(page, person, '/');
  await expect(page).toHaveURL(/\/start\/currencies$/);
  for (const step of ['step-next', 'step-without', 'step-without', 'step-add']) {
    await page.waitForTimeout(400);
    await page.getByTestId(step).click();
  }
  await expect(page).toHaveURL(/\/start\/goal\/new$/);
  await SCREENS[0]!.fill(page);
  /* A press right after the screen has changed is let go there. */
  await page.waitForTimeout(400);
  const answers = await loseAnswers(page, environment.api, '/goals');
  await page.getByTestId('form-submit').click();
  await expect(page.getByTestId('form-words').getByRole('alert')).toHaveText(MAYBE, {
    timeout: ANSWERED,
  });
  answers.hear();
  await page.getByTestId('form-submit').click();
  await expect(page).toHaveURL(/\/start\/goal$/);
  expect(await count(person, '/goals')).toBe(1);
  expect(answers.keys.size).toBe(1);
});

/*
 * After the second review: a sheet that stays on the page is opened for one record
 * after another. The refusal of the queue is put in the server's place; what is
 * counted is still the rows of the database.
 */
for (const kind of KINDS.filter((k) => k.name !== 'expense'))
  test(`of two refused writes, a ${kind.name} put right with its answer lost touches only itself`, async ({
    page,
    person,
    environment,
  }) => {
    const accounts = await twoAccounts(person);
    if (kind.name === 'inflow')
      await person.api('POST', '/income-sources', {
        name: 'Alpha',
        currency: 'USD',
        grossAmount: '0',
        taxRate: '0',
        commissionRate: '0',
        payDays: [],
        isPrimary: false,
        activeFrom: '2026-01-01',
      });
    const list = kind.list(accounts);
    await enter(page, person, '/');
    await expect(page.getByTestId('quick-add')).toBeVisible();
    /* The lists the sheet reads have to be there before the connection goes. */
    await write(page, kind.name === 'inflow' ? { ...kind, fill: async () => {} } : kind, accounts);
    if (kind.name === 'inflow')
      await expect(page.locator('[data-testid="inflow-source"] option').first()).toHaveText(
        /Alpha/,
      );
    await page.context().setOffline(true);
    const refuse = `${environment.api}${list}`;
    await page.route(refuse, (route) =>
      route.request().method() === 'POST'
        ? route.fulfill({
            status: 409,
            headers: { 'access-control-allow-origin': '*' },
            json: { code: 'refused', message: '' },
          })
        : route.fallback(),
    );
    const offline = { ...kind, fill: kind.name === 'inflow' ? async () => {} : kind.fill };
    await amountOf(page).fill('11');
    await confirmOf(page).click();
    await expect(confirmOf(page)).toHaveCount(0);
    await write(page, offline, accounts, '12');
    await confirmOf(page).click();
    await expect(confirmOf(page)).toHaveCount(0);
    await page.context().setOffline(false);
    const notice = page.getByTestId('unsaved-notice');
    await expect(notice).toContainText('2 записи', { timeout: 20_000 });
    await page.unroute(refuse);
    expect(await count(person, list)).toBe(kind.before);

    const cards = page.locator('[data-testid^="unsaved-row-"]');
    const press = async (what: 'fix' | 'retry', n: number) => {
      await notice.click();
      await cards.nth(n).locator(`[data-testid^="unsaved-${what}-"]`).click();
    };
    const leave = async () => {
      await page.keyboard.press('Escape');
      await expect(confirmOf(page)).toHaveCount(0);
    };
    const question = page.getByTestId('saved-before');
    await press('fix', 0);
    await expect(amountOf(page)).toHaveValue(/^11/);
    const answers = await loseAnswers(page, environment.api, list);
    await confirmOf(page).click();
    await expect(page.getByText(MAYBE)).toBeVisible({ timeout: ANSWERED });
    answers.hear();
    await amountOf(page).fill('15');
    await confirmOf(page).click();
    await expect(question).toBeVisible();
    await page.getByTestId('saved-before-back').click();
    await expect(question).toBeHidden();
    await leave();

    await press('fix', 1);
    await expect(amountOf(page)).toHaveValue(/^12/);
    await expect(question).toHaveCount(0);
    await expect(notice).toContainText('2 записи');
    await confirmOf(page).click();
    await expect(confirmOf(page)).toHaveCount(0);
    await expect(notice).toContainText('1 запись');
    expect(await count(person, list)).toBe(kind.before + 2);

    /* What is left is the first one, and it is saved: nothing is written once more. */
    await press('retry', 0);
    await expect(notice).toHaveCount(0);
    expect(await count(person, list)).toBe(kind.before + 2);
    expect(answers.keys.size).toBe(2);
  });

test('nothing lies over the question on the smallest phone', async ({
  page,
  person,
  environment,
}) => {
  await page.setViewportSize({ width: 320, height: 568 });
  const accounts = await twoAccounts(person);
  await enter(page, person, '/');
  await write(page, KINDS[1]!, accounts);
  const answers = await loseAnswers(page, environment.api, '/transfers');
  await confirmOf(page).click();
  await expect(page.getByText(MAYBE)).toBeVisible({ timeout: ANSWERED });
  answers.hear();
  await amountOf(page).fill('20');
  await confirmOf(page).click();
  const title = page.getByTestId('saved-before').getByRole('heading');
  await expect(title).toBeVisible();
  await expect(page.getByText(MAYBE)).toHaveCount(0);
  const covered = () =>
    title.evaluate((el) => {
      const { left, top, width, height } = el.getBoundingClientRect();
      const on = document.elementFromPoint(left + width / 2, top + height / 2);
      return !(on && (el.contains(on) || on.contains(el)));
    });
  expect(await covered()).toBe(false);
});
