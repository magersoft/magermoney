import type { Page, Route } from '@playwright/test';
import { expect, test, type Person } from './fixtures/local';
import { client } from './support/demo-user';
import { monthBack } from './support/sheet-months';

/**
 * The large figure of Home on the days it used to be wrong: money that came on
 * the day of the close, a server that does not say when, and an app left open
 * overnight. The rules themselves are tested in `packages/domain`; here they
 * meet the answers of the real API.
 */
const card = (page: Page) => page.getByTestId('dash-vessel');
const headline = (page: Page) => page.getByTestId('vessel-headline');

/** The day here, where the browser is too. */
const today = () => {
  const now = new Date();
  const two = (n: number) => String(n).padStart(2, '0');
  return `${now.getFullYear()}-${two(now.getMonth() + 1)}-${two(now.getDate())}`;
};

/** Closed a moment ago at $1 000, on a plan of $600. */
async function closedToday(person: Person, pay: { grossAmount: string; payDays?: number[] }) {
  await person.api('PATCH', '/me', { defaultCurrency: 'USD', reportingCurrencies: ['USD'] });
  const { id: account } = await person.createAccount('Everyday');
  await person.api('POST', '/budgets', {
    name: 'Everything',
    monthlyLimit: '600',
    currency: 'USD',
    activeFrom: '2024-01-01',
  });
  const source = (await (
    await person.api('POST', '/income-sources', {
      name: 'Work',
      ...pay,
      currency: 'USD',
      defaultAccountId: account,
    })
  ).json()) as { id: string };
  const admin = client('E2E_SUPABASE_SERVICE_ROLE_KEY');
  const id = crypto.randomUUID();
  const insert = async (table: string, row: object) => {
    const { error } = await admin.from(table).insert(row);
    if (error) throw new Error('Could not seed ' + table);
  };
  await insert('snapshots', {
    id,
    user_id: person.id,
    month: monthBack(1).firstDay,
    kind: 'closed',
    taken_on: today(),
    planned_outgo_usd: '600',
  });
  await insert('snapshot_balances', {
    snapshot_id: id,
    user_id: person.id,
    account_id: account,
    amount: '1000',
    currency: 'USD',
  });
  return { account, source: source.id };
}

/** Since then $500 has come and $100 has gone. */
async function paidAfterTheClose(person: Person) {
  const { account, source } = await closedToday(person, { grossAmount: '500' });
  await person.api('POST', '/inflows', {
    incomeSourceId: source,
    amount: '500',
    receivedOn: today(),
    accountId: account,
  });
  await person.api('POST', `/accounts/${account}/balances`, { amount: '1400' });
}

async function open(page: Page, person: Person) {
  await page.goto('/sign-in');
  await person.openSession(page);
  await page.goto('/');
}

test('money that came after the close, on its very day, is counted once', async ({
  page,
  person,
}) => {
  await paidAfterTheClose(person);
  await open(page, person);
  await expect(headline(page)).toContainText('500');
  await expect(card(page)).not.toHaveAttribute('data-reason');
  await expect(page.getByTestId('vessel-action')).toHaveCount(0);
});

test('a server that does not say when things were written gets no figure and no second pay', async ({
  page,
  person,
  environment,
}) => {
  await paidAfterTheClose(person);
  const without = (field: string) => async (route: Route) => {
    if (route.request().method() !== 'GET') return route.fallback();
    const response = await route.fetch();
    const text = (await response.text()).replace(new RegExp(`"${field}":"[^"]*",?`, 'g'), '');
    return route.fulfill({ response, body: text.replaceAll(',}', '}') });
  };
  await page.route(`${environment.api}/inflows*`, without('createdAt'));
  await page.route(`${environment.api}/snapshots*`, without('takenAt'));
  await open(page, person);
  await expect(card(page)).toHaveAttribute('data-reason', 'no-order');
  await expect(card(page)).toHaveAttribute('data-state', 'plan');
  await expect(page.getByTestId('vessel-action')).toHaveCount(0);
  await expect(card(page)).not.toContainText('Записать');
});

test('left open overnight, Home is on the new day when it is come back to', async ({
  page,
  person,
  whileOffline,
}) => {
  await paidAfterTheClose(person);
  await open(page, person);
  await expect(headline(page)).toContainText('500');
  const pace = page.getByTestId('vessel-pace');
  await expect(pace).not.toContainText('1-й день');
  await whileOffline(async () => {
    await page.clock.setSystemTime(Date.now() + 24 * 60 * 60 * 1000);
    await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
    await expect(pace).toContainText('1-й день');
  });
});

test('on the pay day Home asks for the pay, and written down it is not on the account twice', async ({
  page,
  person,
}) => {
  /* $200 has come and is in the balance already, $300 has gone; nobody has recorded the pay. */
  const { account } = await closedToday(person, {
    grossAmount: '200',
    payDays: [new Date().getDate()],
  });
  await person.api('POST', `/accounts/${account}/balances`, { amount: '900' });
  await open(page, person);
  await expect(headline(page)).toContainText('500');
  const line = page.getByTestId('vessel-pay-today');
  await expect(line).toContainText('Сегодня день выплаты');
  await expect(card(page)).not.toContainText('В плане');
  /* Nor that less has gone than planned: the pay may be what it is less by. */
  await expect(card(page)).not.toContainText(/меньше, чем по плану|ровно по плану/);

  await page.getByTestId('vessel-pay-action').click();
  const sheet = page.getByRole('dialog');
  await expect(sheet.getByTestId('inflow-account').locator('select')).toHaveValue('');
  /* Why it is empty, and when to choose one all the same. */
  await expect(sheet.getByTestId('inflow-account')).toContainText('Если деньги уже в остатке');
  await sheet.locator('[data-slot="quick-action-amount"] input').fill('200');
  await sheet.getByRole('button', { name: 'Записать', exact: true }).click();

  await expect(headline(page)).toContainText('300');
  await expect(line).toHaveCount(0);
  const accounts = (await (await person.api('GET', '/accounts')).json()) as {
    id: string;
    balance: string;
  }[];
  expect(accounts.find(({ id }) => id === account)?.balance).toBe('900');
});

test('pay that came the day before is noticed in the balance, and written down once', async ({
  page,
  person,
}) => {
  const tomorrow = new Date();
  tomorrow.setDate(tomorrow.getDate() + 1);
  const { account } = await closedToday(person, {
    grossAmount: '200',
    payDays: [tomorrow.getDate()],
  });
  /* $300 has gone, and then $200 has come: nobody has recorded the pay. */
  await person.api('POST', `/accounts/${account}/balances`, { amount: '700' });
  await open(page, person);
  await expect(headline(page)).toContainText('300');
  const line = page.getByTestId('vessel-pay-today');
  await expect(line).toHaveCount(0);

  await person.api('POST', `/accounts/${account}/balances`, { amount: '900' });
  await page.reload();
  await expect(headline(page)).toContainText('500');
  await expect(line).toContainText('Возможно, выплата уже на счёте');
  await expect(card(page)).not.toContainText('В плане');

  await page.getByTestId('vessel-pay-action').click();
  const sheet = page.getByRole('dialog');
  await expect(sheet.getByTestId('inflow-account').locator('select')).toHaveValue('');
  await sheet.locator('[data-slot="quick-action-amount"] input').fill('200');
  await sheet.getByRole('button', { name: 'Записать', exact: true }).click();

  await expect(headline(page)).toContainText('300');
  await expect(line).toHaveCount(0);
  const accounts = (await (await person.api('GET', '/accounts')).json()) as {
    id: string;
    balance: string;
  }[];
  expect(accounts.find(({ id }) => id === account)?.balance).toBe('900');
});
