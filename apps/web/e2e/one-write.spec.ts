import type { Page, Route } from '@playwright/test';
import { expect, test, type Person } from './fixtures/local';

/**
 * What the critic of TASK-204 has shown: which answer is the newest, that one record is
 * written by one thing at a time, and that whoever only hears the app hears each try. The
 * server is held by hand, in Chromium and WebKit, against the real API.
 */

test.describe.configure({ mode: 'parallel', timeout: 60_000 });
test.use({ serviceWorkers: 'block' });

const field = (page: Page, id: string) => page.locator(`[data-testid="${id}"] input`);
const enter = async (page: Page, person: Person, at: string) => {
  await page.goto('/sign-in');
  await person.openSession(page);
  await page.goto(at);
};
const budget = async (person: Person) => {
  const answer = await person.api('POST', '/budgets', {
    name: 'Before',
    monthlyLimit: '500',
    currency: 'EUR',
    activeFrom: '2026-01-01',
  });
  return (await answer.json()) as { id: string };
};
const fillBudget = async (page: Page) => {
  await field(page, 'budget-name').fill('Before');
  await field(page, 'budget-limit').fill('500');
  await expect(page.getByTestId('budget-currency')).toContainText('EUR');
};

/** Holds the requests of one method to one address, each until it is let go. */
async function hold(page: Page, url: string, method: string) {
  const held: ((given?: Parameters<Route['fulfill']>[0]) => Promise<void>)[] = [];
  let holding = true;
  let sent = 0;
  await page.route(url, async (route) => {
    if (route.request().method() !== method) return route.fallback();
    sent += 1;
    if (!holding) return route.fallback();
    await new Promise<void>((done) =>
      held.push(async (given) => {
        await (given ? route.fulfill(given) : route.continue()).catch(() => undefined);
        done();
      }),
    );
  });
  return {
    sent: () => sent,
    waiting: () => held.length,
    /** The first one that waits: the real answer, or what it is given. */
    next: (given?: Parameters<Route['fulfill']>[0]) => held.shift()!(given),
    free: async () => {
      holding = false;
      for (const go of held.splice(0)) await go();
    },
  };
}

/** Everything that came into the live line, each time that it did. */
async function hear(page: Page) {
  await page.evaluate(() => {
    const heard: string[] = [];
    Object.assign(window, { heard });
    const line = document.querySelector('[data-slot="announcer"]')!;
    new MutationObserver(() => {
      const words = line.textContent!.trim();
      if (words) heard.push(words);
    }).observe(line, { subtree: true, characterData: true, childList: true });
  });
  return () => page.evaluate(() => (window as unknown as { heard: string[] }).heard);
}

test('a repeat that is answered as the first try was shows what the record is now', async ({
  page,
  person,
  environment,
}) => {
  await enter(page, person, '/plan/budgets/new');
  await fillBudget(page);
  const url = `${environment.api}/budgets`;
  const lists = await hold(page, url, 'GET');
  let tries = 0;
  let replayed: string | undefined;
  await page.route(url, async (route) => {
    if (route.request().method() !== 'POST') return route.fallback();
    tries += 1;
    const answer = await route.fetch();
    if (tries > 1) {
      replayed = answer.headers()['idempotent-replayed'];
      return route.fulfill({ response: answer });
    }
    /* It is written, the answer is lost, and another device changes it before the repeat. */
    const { id, version } = (await answer.json()) as { id: string; version: string };
    const patch = await person.api('PATCH', `/budgets/${id}`, {
      name: 'After',
      monthlyLimit: '900',
      version,
    });
    expect(patch.ok).toBe(true);
    await route.abort('failed');
  });
  await page.evaluate(() => {
    const shown: string[] = [];
    Object.assign(window, { shown });
    new MutationObserver(() => {
      if (document.querySelector('main')?.textContent?.includes('Before')) shown.push('Before');
    }).observe(document.body, { subtree: true, childList: true, characterData: true });
  });
  const save = page.getByTestId('form-submit');
  await save.click();
  await expect.poll(() => replayed, { timeout: 20_000 }).toBe('true');
  await expect.poll(() => lists.waiting()).toBeGreaterThan(0);
  /* The list is not here yet, so the form is, and it says that it is at work. */
  await page.waitForTimeout(500);
  await expect(save).toHaveAttribute('aria-busy', 'true');
  await lists.free();
  await expect(save).toHaveCount(0);
  await expect(page.locator('main')).toContainText('After');
  await expect(page.locator('main')).toContainText('900');
  expect(await page.evaluate(() => (window as unknown as { shown: string[] }).shown)).toEqual([]);
  expect(tries).toBe(2);
});

test('a list that was asked for before the record was made does not hide it', async ({
  page,
  person,
  environment,
}) => {
  await page.goto('/sign-in');
  await person.openSession(page);
  const lists = await hold(page, `${environment.api}/budgets`, 'GET');
  await page.goto('/plan/budgets/new');
  await fillBudget(page);
  await expect.poll(() => lists.waiting()).toBeGreaterThan(0);
  const early = lists.waiting();
  await page.getByTestId('form-submit').click();
  await expect(page).toHaveURL(/\/plan/);
  /* It was asked for once more, and the first one comes with what there was then. */
  await expect.poll(() => lists.waiting()).toBeGreaterThan(early);
  for (let i = 0; i < early; i++) await lists.next({ json: [] });
  await page.waitForTimeout(300);
  await expect(page.getByTestId('budgets-empty')).toHaveCount(0);
  await lists.free();
  await expect(page.locator('main')).toContainText('Before');
  await expect(page.getByTestId('budgets-empty')).toHaveCount(0);
});

test('a budget is saved, ended or deleted, one at a time and by its own name', async ({
  page,
  person,
  environment,
}) => {
  const { id } = await budget(person);
  await enter(page, person, `/plan/budgets/${id}/edit`);
  const save = page.getByTestId('form-submit');
  const end = page.getByTestId('budget-end');
  const del = page.getByTestId('budget-delete');
  await expect(field(page, 'budget-name')).toHaveValue('Before');
  const heard = await hear(page);
  const edits = await hold(page, `${environment.api}/budgets/${id}`, 'PATCH');

  await field(page, 'budget-name').fill('Other');
  await save.click();
  await expect(save.locator('[data-slot="pending-ring"]')).toBeVisible();
  await expect(page.locator('[data-slot="pending-ring"]')).toHaveCount(1);
  await expect(end).toBeDisabled();
  await expect(del).toBeDisabled();
  await expect(page.locator('main')).not.toContainText('Завершаем…');
  expect(await heard()).toEqual(['Сохраняем…']);
  await edits.next({ status: 500, json: { error: { code: 'internal', message: 'boom' } } });
  await expect(end).toBeEnabled();

  await end.click();
  await expect(end.locator('[data-slot="pending-ring"]')).toBeVisible();
  await expect(page.locator('[data-slot="pending-ring"]')).toHaveCount(1);
  await expect(save).toBeDisabled();
  await expect(del).toBeDisabled();
  await field(page, 'budget-name').press('Enter');
  expect(edits.sent()).toBe(2);
  /* As long as any other wait, and told of the same way. */
  await expect(page.getByText('Сервер отвечает дольше обычного')).toBeVisible({ timeout: 10_000 });
  await edits.next();
  await expect(end).toHaveCount(0);
  await expect(page).toHaveURL(/\/plan\?tab=budgets$/);
  expect((await heard()).filter((words) => words === 'Сохраняем…')).toHaveLength(1);
  expect(edits.sent()).toBe(2);
});

test('a source that is being ended cannot be deleted in the same moment', async ({
  page,
  person,
  environment,
}) => {
  const made = await person.api('POST', '/income-sources', {
    name: 'Work',
    grossAmount: '600',
    currency: 'USD',
    payDays: [12],
    activeFrom: '2026-01-01',
  });
  const { id } = (await made.json()) as { id: string };
  await enter(page, person, `/plan/income/${id}`);
  const url = `${environment.api}/income-sources/${id}`;
  const edits = await hold(page, url, 'PATCH');
  const deletions = await hold(page, url, 'DELETE');
  const end = page.getByTestId('source-end');
  await end.click();
  await expect(end).toHaveAttribute('aria-busy', 'true');
  for (const other of ['source-delete', 'source-edit', 'source-record-inflow', 'payday-mark'])
    await expect(page.getByTestId(other)).toBeDisabled();
  await page.getByTestId('source-delete').click({ force: true });
  await expect(page.getByRole('alertdialog')).toHaveCount(0);
  await edits.next();
  await expect(page.getByTestId('source-delete')).toBeEnabled();
  expect([edits.sent(), deletions.sent()]).toEqual([1, 0]);
});

test('a second try is heard like the first, and each of them once', async ({
  page,
  person,
  environment,
}) => {
  await enter(page, person, '/plan/budgets/new');
  await fillBudget(page);
  await page.route(`${environment.api}/budgets`, async (route) => {
    if (route.request().method() !== 'POST') return route.fallback();
    await new Promise((done) => setTimeout(done, 710));
    await route.fulfill({ status: 409, json: { error: { code: 'conflict', message: 'no' } } });
  });
  const heard = await hear(page);
  const save = page.getByTestId('form-submit');
  for (const times of [1, 2]) {
    await save.click();
    await expect(save).toHaveAttribute('aria-busy', 'true');
    await expect(save).not.toHaveAttribute('aria-busy', 'true');
    expect((await heard()).filter((words) => words === 'Создаём…')).toHaveLength(times);
  }
});

test('the link by mail and Google do not go out together', async ({ page, environment }) => {
  await page.goto('/sign-in');
  const letters = await hold(page, `${environment.auth}/auth/v1/otp*`, 'POST');
  let google = 0;
  await page.route(`${environment.auth}/auth/v1/authorize*`, (route) => {
    google += 1;
    return route.abort();
  });
  await page.locator('#email').fill('somebody@example.test');
  await page.locator('#email').press('Enter');
  await expect(page.getByTestId('sign-in-send')).toHaveAttribute('aria-busy', 'true');
  await page.locator('#email').press('Enter');
  await expect(page.getByTestId('sign-in-google')).toBeDisabled();
  await page.getByTestId('sign-in-google').click({ force: true });
  expect([letters.sent(), google]).toEqual([1, 0]);
  await letters.next({ status: 500, json: { code: 500, msg: 'no' } });
  await expect(page.getByTestId('sign-in-google')).toBeEnabled();
});
