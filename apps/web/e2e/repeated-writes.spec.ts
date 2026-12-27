import type { Page } from '@playwright/test';
import { expect, test, type Person } from './fixtures/local';

/**
 * One save, one record (TASK-152), in Chromium and WebKit against the real API:
 * a button pressed over and over until its screen is gone, and an answer that is
 * lost after the server has written the record.
 */

const field = (page: Page, id: string) => page.locator(`[data-testid="${id}"] input`);
const next = (page: Page) => page.getByTestId('budget-next');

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
    what: 'two budgets',
    at: '/plan/budgets/new',
    lists: { '/budgets': 2 },
    button: '[data-testid="budget-next"]',
    async fill(page) {
      await next(page).click();
      await next(page).click();
      await page.getByTestId('budget-chip-groceries').click();
      await page.getByTestId('budget-chip-dining').click();
      await next(page).click();
      await field(page, 'budget-limit-groceries').fill('300');
      await field(page, 'budget-limit-dining').fill('80');
      await next(page).click();
      await expect(page.getByTestId('budget-summary')).toBeVisible();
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

/** The server writes the record and the page never hears of it: every try but the last. */
async function loseAnswers(page: Page, api: string, path: string) {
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
  await expect(page.locator('form [role="alert"]')).toHaveText(MAYBE, { timeout: 15_000 });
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
  await expect(page.getByText(MAYBE)).toBeVisible({ timeout: 15_000 });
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
  await expect(page.locator('form [role="alert"]')).toHaveText(MAYBE, { timeout: 15_000 });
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
  await expect(page.getByText(MAYBE)).toBeVisible({ timeout: 15_000 });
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
