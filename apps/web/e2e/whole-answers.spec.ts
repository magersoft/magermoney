import type { Page } from '@playwright/test';
import { expect, test, type Person } from './fixtures/local';

/**
 * Two edits that touch one answer (TASK-172, ADR 0031), in Chromium and WebKit
 * against the real API. The question shows all of the answer, what is written is
 * what was shown, and no record appears that nobody has entered.
 */

test.describe.configure({ timeout: 60_000 });
test.use({ serviceWorkers: 'block' });

const DAY = '2026-01-01';
const field = (page: Page, id: string) => page.locator(`[data-testid="${id}"] input`);
const amount = (page: Page) => page.locator('[data-slot="quick-action-amount"] input');
const confirm = (page: Page) => page.locator('[data-slot="quick-action-confirm"]');
const now = (page: Page) => page.getByTestId('changed-now');
const mine = (page: Page) => page.getByTestId('changed-mine');
const card = (page: Page, what: 'fix' | 'retry' | 'dismiss') =>
  page.locator(`[data-testid^="unsaved-${what}-"]`);

async function enter(page: Page, person: Person) {
  await page.goto('/sign-in');
  await person.openSession(page);
}
async function made<T extends object>(person: Person, path: string, body: object) {
  return (await (await person.api('POST', path, body)).json()) as T & { id: string };
}
const account = (person: Person, name: string, currency: string) =>
  made(person, '/accounts', {
    name,
    bank: 'Quick test provider',
    country: 'PT',
    currency,
    kind: 'bank_account',
    openingBalance: { amount: '1000' },
  });
const list = async <T>(person: Person, path: string) =>
  (await (await person.api('GET', path)).json()) as T[];

async function transferOf(person: Person) {
  const from = await account(person, 'Alpha', 'USD');
  const to = await account(person, 'Beta', 'EUR');
  const { id } = await made(person, '/transfers', {
    fromAccountId: from.id,
    toAccountId: to.id,
    amountSent: '110',
    amountReceived: '100',
  });
  const read = async () => {
    const [row] = await list<{ amountSent: string; amountReceived: string }>(person, '/transfers');
    return [Number(row!.amountSent), Number(row!.amountReceived)];
  };
  return { id, read };
}

for (const answer of ['save-mine', 'keep-theirs'] as const)
  test(`a transfer between currencies whose two sides were changed elsewhere: ${answer}`, async ({
    page,
    person,
  }) => {
    const { id, read } = await transferOf(person);
    await enter(page, person);
    await page.goto('/transfers');
    await page.getByTestId(`transfer-${id}`).click();
    await amount(page).fill('120');
    await person.api('PATCH', `/transfers/${id}`, { amountSent: '200', amountReceived: '180' });
    await confirm(page).click();

    // Both sides are told: the one nobody touched here is not said to be the person's.
    await expect(now(page)).toHaveCount(2);
    await expect(now(page).nth(0)).toContainText('200');
    await expect(mine(page).nth(0)).toContainText('120');
    await expect(now(page).nth(1)).toContainText('180');
    await expect(mine(page).nth(1)).toHaveText(/Останется как сейчас/);
    expect(await read()).toEqual([200, 180]);

    await page.getByTestId(`changed-${answer}`).click();
    await expect(confirm(page)).toHaveCount(0);
    await expect.poll(read).toEqual(answer === 'save-mine' ? [120, 180] : [200, 180]);
  });

for (const answer of ['save-mine', 'keep-theirs'] as const)
  test(`an expense whose period was changed elsewhere asks about a new sum: ${answer}`, async ({
    page,
    person,
  }) => {
    const { id } = await made(person, '/expenses', {
      name: 'Alpha',
      categoryName: 'Test',
      amount: '10',
      currency: 'USD',
      period: 'monthly',
      billingDay: null,
      billingMonth: null,
      isEssential: false,
      activeFrom: DAY,
      activeTo: null,
    });
    const read = async () => {
      const [row] = await list<{ amount: string; period: string }>(person, '/expenses');
      return [Number(row!.amount), row!.period];
    };
    await enter(page, person);
    await page.goto(`/plan/expenses/${id}/edit`);
    await field(page, 'expense-amount').fill('12');
    await person.api('PATCH', `/expenses/${id}`, { period: 'yearly' });
    await page.getByTestId('form-submit').click();

    await expect(page.getByTestId('changed-rows')).toContainText('Раз в год');
    await expect(page.getByTestId('changed-rows')).toContainText('Каждый месяц');
    await expect(mine(page).first()).toContainText('12');
    expect(await read()).toEqual([10, 'yearly']);

    await page.getByTestId(`changed-${answer}`).click();
    await expect(page.getByTestId('form-submit')).toHaveCount(0);
    await expect.poll(read).toEqual(answer === 'save-mine' ? [12, 'monthly'] : [10, 'yearly']);
  });

async function inflowOf(person: Person) {
  const dollars = await account(person, 'Alpha', 'USD');
  const euros = await account(person, 'Beta', 'EUR');
  const source = await made(person, '/income-sources', {
    name: 'Test source',
    grossAmount: '0',
    currency: 'USD',
    taxRate: '0',
    commissionRate: '0',
    payDays: [],
    isPrimary: false,
    activeFrom: DAY,
  });
  const { id } = await made(person, '/inflows', {
    incomeSourceId: source.id,
    amount: '50',
    accountId: dollars.id,
  });
  const read = async () => {
    const [row] = await list<{ amount: string; accountId: string; creditedAmount: string }>(
      person,
      `/inflows?sourceId=${source.id}`,
    );
    return [Number(row!.amount), row!.accountId, Number(row!.creditedAmount)];
  };
  const move = () =>
    person.api('PATCH', `/inflows/${id}`, { accountId: euros.id, creditedAmount: '45' });
  return { id, at: `/plan/income/${source.id}`, euros: euros.id, read, move };
}

/** The sheet with the inflow as it is now and mine over it: what arrived is entered once more. */
async function entersAgain(page: Page) {
  const credited = field(page, 'inflow-credited');
  await expect(credited).toHaveValue('');
  await expect(credited).toBeFocused();
  await expect(credited).toHaveAttribute('aria-invalid', 'true');
  await expect(amount(page)).toHaveValue('60');
  await credited.fill('55');
  await confirm(page).click();
  await expect(confirm(page)).toHaveCount(0);
}

test('an inflow that went to an account in another currency asks for what arrived there', async ({
  page,
  person,
}) => {
  const { id, at, euros, read, move } = await inflowOf(person);
  await enter(page, person);
  await page.goto(at);
  await page.getByTestId(`inflow-row-${id}`).click();
  await amount(page).fill('60');
  await move();
  await confirm(page).click();

  const rows = page.getByTestId('changed-rows');
  await expect(rows).toContainText('Beta');
  await expect(rows).toContainText('Введите заново: счёт уже другой');
  await page.getByTestId('changed-save-mine').click();
  expect(await read()).toEqual([50, euros, 45]);
  await entersAgain(page);
  await expect.poll(read).toEqual([60, euros, 55]);
});

test('the same inflow changed without a network is entered again from its card', async ({
  page,
  person,
  whileOffline,
}) => {
  const { id, at, euros, read, move } = await inflowOf(person);
  await enter(page, person);
  await page.goto(at);
  await expect(page.getByTestId(`inflow-row-${id}`)).toBeVisible();
  await whileOffline(async () => {
    await page.getByTestId(`inflow-row-${id}`).click();
    await amount(page).fill('60');
    await confirm(page).click();
    await expect(confirm(page)).toHaveCount(0);
    await move();
  });
  await page.getByTestId('unsaved-notice').click({ timeout: 20_000 });
  await expect(page.getByTestId('changed-rows')).toContainText('Введите заново: счёт уже другой');
  // Nothing here can be sent as it is, so the card does not offer it.
  await expect(card(page, 'retry')).toHaveCount(0);
  await card(page, 'fix').click();
  expect(await read()).toEqual([50, euros, 45]);
  await entersAgain(page);
  await expect.poll(read).toEqual([60, euros, 55]);
  await expect(page.getByTestId('unsaved-notice')).toHaveCount(0);
});

for (const answer of ['retry', 'dismiss'] as const)
  test(`the card of a change made without a network saves the rest of it: ${answer}`, async ({
    page,
    person,
    whileOffline,
  }) => {
    const { id } = await account(person, 'Alpha', 'USD');
    const [entry] = await list<{ id: string }>(person, `/accounts/${id}/balances`);
    const read = async () => {
      const [row] = await list<{ amount: string; note: string }>(
        person,
        `/accounts/${id}/balances`,
      );
      return [Number(row!.amount), row!.note];
    };
    await enter(page, person);
    await page.goto(`/accounts/${id}`);
    const row = page.locator('button[data-testid^="balance-entry-"]');
    await expect(row).toBeVisible();
    await whileOffline(async () => {
      await row.click();
      await amount(page).fill('200');
      await field(page, 'balance-note').fill('Checked');
      await confirm(page).click();
      await expect(confirm(page)).toHaveCount(0);
      await person.api('PATCH', `/balances/${entry!.id}`, { amount: '300' });
    });
    await page.getByTestId('unsaved-notice').click({ timeout: 20_000 });
    await expect(now(page)).toHaveCount(1);
    await expect(now(page)).toContainText('300');
    expect(await read()).toEqual([300, null]);
    await card(page, answer).click();
    await expect(page.locator('[data-testid^="unsaved-row-"]')).toHaveCount(0);
    await expect.poll(read).toEqual([answer === 'retry' ? 200 : 300, 'Checked']);
  });

test('a rate that came to the list under the open sheet is asked about', async ({
  page,
  person,
}) => {
  await person.api('POST', '/me/currencies', { code: 'EUR' });
  const today = new Date().toISOString().slice(0, 10);
  const put = (value: string) =>
    person.api('PUT', '/rates/manual', { base: 'EUR', date: today, value });
  const read = async () => {
    const rates = await list<{ base: string; source: string; value: string }>(person, '/rates');
    return Number(rates.find((r) => r.base === 'EUR' && r.source === 'manual')!.value);
  };
  await put('1.1');
  // What is on the page grows old at once, and coming back to it asks for the list again.
  await page.addInitScript(() => {
    const real = Date.now.bind(Date);
    let ahead = 0;
    Date.now = () => real() + ahead;
    addEventListener('test-minutes-later', () => (ahead += 120_000));
  });
  await enter(page, person);
  await page.goto('/settings/rates');
  await expect(page.getByTestId('rate-row-EUR')).toContainText('1,1');
  await page.getByTestId('rate-row-EUR').getByRole('button').first().click();
  await amount(page).fill('1.3');
  await put('1.2');
  const fresh = page.waitForResponse(
    (r) => new URL(r.url()).pathname === '/rates' && r.request().method() === 'GET' && r.ok(),
  );
  await page.evaluate(() => {
    dispatchEvent(new Event('test-minutes-later'));
    document.dispatchEvent(new Event('visibilitychange', { bubbles: true }));
  });
  await fresh;
  await expect(page.getByTestId('rate-row-EUR')).toContainText('1,2');
  await confirm(page).click();
  await expect(now(page)).toContainText('1,2');
  await expect(mine(page)).toContainText('1,3');
  expect(await read()).toBe(1.2);
  await page.getByTestId('changed-save-mine').click();
  await expect(confirm(page)).toHaveCount(0);
  await expect.poll(read).toBe(1.3);
});

test('two changes made around a restart go in their order though the clock was put back', async ({
  page,
  person,
  environment,
  whileOffline,
}) => {
  const { id } = await account(person, 'Alpha', 'USD');
  const [entry] = await list<{ id: string }>(person, `/accounts/${id}/balances`);
  const read = async () =>
    Number((await list<{ amount: string }>(person, `/accounts/${id}/balances`))[0]!.amount);
  // Everything but this edit is answered; it is on its way until it is let go.
  let go = () => {};
  const gate = new Promise<void>((resolve) => (go = resolve));
  const sent: string[] = [];
  await page.route(`${environment.api}/balances/${entry!.id}`, async (route) => {
    if (route.request().method() !== 'PATCH') return route.fallback();
    await gate;
    const response = await route.fetch().catch(() => undefined);
    if (!response) return;
    const { amount: value } = route.request().postDataJSON() as { amount: string };
    sent.push(`${Number(value)} ${response.status()}`);
    await route.fulfill({ response }).catch(() => undefined);
  });
  const change = async (value: string) => {
    await page.locator('button[data-testid^="balance-entry-"]').click();
    await amount(page).fill(value);
    await confirm(page).click();
    await expect(confirm(page)).toHaveCount(0);
    await expect(page.locator('button[data-testid^="balance-entry-"]')).toContainText(value);
  };
  await enter(page, person);
  await page.goto(`/accounts/${id}`);
  await expect(page.locator('button[data-testid^="balance-entry-"]')).toBeVisible();
  await whileOffline(() => change('200'));
  await page.addInitScript(() => {
    const real = Date.now.bind(Date);
    Date.now = () => real() - 3_600_000;
  });
  await page.reload();
  await expect(page.locator('button[data-testid^="balance-entry-"]')).toBeVisible();
  await whileOffline(() => change('300'));
  go();
  // The first may arrive once more: the request the reload cut off was on its way too.
  const taken = () => sent.filter((one) => one.endsWith(' 200')).at(-1);
  await expect.poll(taken, { timeout: 40_000 }).toBe('300 200');
  await expect.poll(read).toBe(300);
  await expect(page.getByTestId('unsaved-notice')).toHaveCount(0);
});
