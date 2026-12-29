import type { BrowserContext, Page } from '@playwright/test';
import { expect, test, type Person } from './fixtures/local';
import { client } from './support/demo-user';
import { capital, monthBack } from './support/sheet-months';
import { toasts } from './support/toasts';

/**
 * A record made without a connection that arrives after another device has moved the
 * same money (ADR 0008). Nothing is counted twice or lost silently: the person is shown
 * both numbers and says which one is right. One device alone is never asked.
 */

/** No network for the API alone, in either engine, over a reload too: WebKit does not take a page with a worker offline. */
const canLose = (context: BrowserContext, api: string) =>
  context.addInitScript((api) => {
    const lost = () => localStorage.getItem('lost') !== null;
    Object.defineProperty(Navigator.prototype, 'onLine', {
      configurable: true,
      get: () => !lost(),
    });
    const fetch = window.fetch.bind(window);
    window.fetch = (input, init) =>
      lost() && new Request(input).url.startsWith(api)
        ? Promise.reject(new TypeError('Load failed'))
        : fetch(input, init);
  }, api);
const lose = (page: Page) =>
  page.evaluate(() => {
    localStorage.setItem('lost', '1');
    dispatchEvent(new Event('offline'));
  });
const find = (page: Page) =>
  page.evaluate(() => {
    localStorage.removeItem('lost');
    dispatchEvent(new Event('online'));
  });

const field = (page: Page) => page.locator('[data-slot="quick-action-amount"] input');
const confirm = async (page: Page) => {
  await page.locator('[data-slot="quick-action-confirm"]').click();
  await expect(page.locator('[data-slot="quick-action-sheet"]')).toHaveCount(0);
};
const notice = (page: Page) => page.getByTestId('unsaved-notice');
const card = (page: Page) => page.locator('[data-testid^="unsaved-row-"]');
const answer = (page: Page, name: 'together' | 'typed') =>
  page.locator(`[data-testid^="unsaved-${name}-"]`);

/**
 * Another device is taken in hand. The order is told by how long ago the record was
 * made, to within the time a request is on its way, and a person is slower than that.
 */
const onAnotherDevice = (page: Page) => page.waitForTimeout(1500);

/** An account as it was yesterday: what is written today lies over it. */
async function account(person: Person, name: string, amount: string) {
  const recordedAt = new Date(Date.now() - 86_400_000).toISOString();
  const made = await person.api('POST', '/accounts', {
    name,
    bank: 'Late test provider',
    country: 'PT',
    currency: 'USD',
    kind: 'bank_account',
    openingBalance: { amount, recordedAt },
  });
  return ((await made.json()) as { id: string }).id;
}
const read = async <T>(person: Person, path: string) =>
  (await (await person.api('GET', path)).json()) as T;
const amounts = async (person: Person, id: string) =>
  (await read<{ amount: string }[]>(person, `/accounts/${id}/balances`)).map((e) =>
    Number(e.amount),
  );

async function open(page: Page, person: Person, api: string, path: string) {
  await canLose(page.context(), api);
  await page.goto('/sign-in');
  await person.openSession(page);
  await page.goto(path);
}

for (const [choice, recorded] of [
  ['together', 350],
  ['typed', 300],
] as const)
  test(`a balance typed before a transfer from another device is asked about: ${choice}`, async ({
    page,
    person,
    environment,
  }) => {
    const east = await account(person, 'East', '900');
    const west = await account(person, 'West', '500');
    await open(page, person, environment.api, `/accounts/${east}`);
    await expect(page.getByTestId('account-card')).toBeVisible();
    await lose(page);
    await page.getByTestId('account-record').click();
    await field(page).fill('300');
    await confirm(page);
    await onAnotherDevice(page);
    await person.api('POST', '/transfers', {
      fromAccountId: west,
      toAccountId: east,
      amountSent: '50',
    });
    expect(await amounts(person, east)).toEqual([950, 900]);

    await find(page);
    await expect(notice(page)).toBeVisible({ timeout: 20_000 });
    /* Nothing lies over the transfer until the person has said what is right. */
    expect(await amounts(person, east)).toEqual([950, 900]);
    await notice(page).click();
    await expect(card(page)).toContainText('950,00');
    await expect(answer(page, 'together')).toContainText('350,00');
    await expect(answer(page, 'typed')).toContainText('300,00');
    await answer(page, choice).click();
    await expect(card(page)).toHaveCount(0);
    await expect.poll(() => amounts(person, east)).toEqual([recorded, 950, 900]);
    await expect(notice(page)).toHaveCount(0);
  });

test('a transfer typed before a balance entered on another device is asked about', async ({
  page,
  person,
  environment,
}) => {
  const east = await account(person, 'East', '900');
  const west = await account(person, 'West', '500');
  await open(page, person, environment.api, `/accounts/${east}`);
  await expect(page.getByTestId('account-card')).toBeVisible();
  await lose(page);
  await page.getByTestId('account-transfer').click();
  await page.getByTestId('transfer-from').locator('select').selectOption(west);
  await page.getByTestId('transfer-to').locator('select').selectOption(east);
  await field(page).fill('50');
  await confirm(page);
  await onAnotherDevice(page);
  /* Both are looked up at the bank, with the transfer in them. */
  await person.api('POST', `/accounts/${east}/balances`, { amount: '950' });
  await person.api('POST', `/accounts/${west}/balances`, { amount: '450' });

  await find(page);
  await expect(notice(page)).toBeVisible({ timeout: 20_000 });
  expect(await amounts(person, east)).toEqual([950, 900]);
  await notice(page).click();
  await expect(card(page)).toContainText('1 000,00');
  await expect(card(page)).toContainText('400,00');
  await page.locator('[data-testid^="unsaved-dismiss-"]').click();
  await expect(notice(page)).toHaveCount(0);
  expect(await amounts(person, east)).toEqual([950, 900]);
  expect(await amounts(person, west)).toEqual([450, 500]);
});

test('one device is asked nothing of what it has written itself', async ({
  page,
  person,
  environment,
}) => {
  const east = await account(person, 'East', '900');
  const west = await account(person, 'West', '500');
  await open(page, person, environment.api, `/accounts/${east}`);
  await expect(page.getByTestId('account-card')).toBeVisible();
  await lose(page);
  await page.getByTestId('account-transfer').click();
  await page.getByTestId('transfer-from').locator('select').selectOption(west);
  await page.getByTestId('transfer-to').locator('select').selectOption(east);
  await field(page).fill('50');
  await confirm(page);
  await page.getByTestId('account-record').click();
  await field(page).fill('940');
  await confirm(page);
  await page.getByTestId('account-record').click();
  await field(page).fill('930');
  await confirm(page);
  /* The rest of the queue goes out in a page opened anew. */
  await page.reload();
  await expect(page.getByTestId('account-card')).toBeVisible();

  await find(page);
  await expect.poll(() => amounts(person, east), { timeout: 20_000 }).toEqual([930, 940, 950, 900]);
  expect(await amounts(person, west)).toEqual([450, 500]);
  await expect(notice(page)).toHaveCount(0);
});

test('an inflow typed before another device closed the month belongs to that month', async ({
  page,
  person,
  environment,
}) => {
  await person.api('PATCH', '/me', { defaultCurrency: 'USD', reportingCurrencies: ['USD'] });
  const daily = await account(person, 'Daily', '1000');
  await person.api('POST', '/budgets', {
    name: 'Everything',
    monthlyLimit: '600',
    currency: 'USD',
    activeFrom: '2024-01-01',
  });
  const source = (await (
    await person.api('POST', '/income-sources', {
      name: 'Wages',
      grossAmount: '200',
      currency: 'USD',
      payDays: [],
    })
  ).json()) as { id: string };
  /* The month before it was closed too, or this one would have no result to change. */
  const { error } = await client('E2E_SUPABASE_SERVICE_ROLE_KEY')
    .from('snapshots')
    .insert({
      user_id: person.id,
      month: monthBack(2).firstDay,
      kind: 'closed',
      taken_on: monthBack(1).firstDay,
      created_at: `${monthBack(1).firstDay}T12:00:00.000Z`,
      planned_outgo_usd: '600',
    });
  expect(error).toBeNull();
  await open(page, person, environment.api, `/plan/income/${source.id}`);
  const record = page.getByTestId('source-record-inflow');
  await expect(record).toBeVisible();
  await lose(page);
  await record.click();
  await field(page).fill('200');
  await expect(page.getByTestId('inflow-account').locator('select')).toHaveValue('');
  await confirm(page);
  await onAnotherDevice(page);
  const month = monthBack(1);
  const day = await page.evaluate(() => {
    const now = new Date();
    return new Date(now.getTime() - now.getTimezoneOffset() * 60_000).toISOString().slice(0, 10);
  });
  const snapshot = (await (
    await person.api('POST', '/snapshots', { month: month.key, closedOn: day })
  ).json()) as { takenAt: string };

  await find(page);
  const inflows = () => read<{ createdAt: string }[]>(person, '/inflows');
  await expect.poll(async () => (await inflows()).length, { timeout: 20_000 }).toBe(1);
  const [inflow] = await inflows();
  expect(Date.parse(inflow!.createdAt)).toBeLessThan(Date.parse(snapshot.takenAt));
  /* The person has seen that month closed, so the app says that it is another one now. */
  await expect(
    toasts(page).filter({
      hasText: `${capital(month.name)} ${month.key.slice(0, 4)}: итог месяца изменился.`,
    }),
  ).toHaveCount(1);

  /* The balance is looked at again and is what it was: none of the $200 is spent since. */
  await person.api('POST', `/accounts/${daily}/balances`, { amount: '1000' });
  await page.goto('/');
  await expect(page.getByTestId('dash-vessel')).toBeVisible();
  await expect(page.getByTestId('vessel-headline')).toContainText('600');
  await expect(page.getByTestId('vessel-gone').filter({ hasText: '200' })).toHaveCount(0);
});
