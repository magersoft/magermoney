import type { Browser } from '@playwright/test';
import { expect, test, type Person } from './fixtures/local';
import { client } from './support/demo-user';
import { capital, monthBack } from './support/sheet-months';

/**
 * Two people who hold the same money and plan the same month, in euros and
 * roubles. One of them has taken the dollar off the list, as the owner lets
 * anyone do who holds none (TASK-147). The plan of a month is frozen in
 * dollars, and that is the app's affair: no screen may tell the two apart.
 */

async function insert(table: string, rows: Record<string, unknown>[]) {
  const { error } = await client('E2E_SUPABASE_SERVICE_ROLE_KEY').from(table).insert(rows);
  if (error) throw new Error(`Could not seed ${table}`);
}

/** Two months closed earlier, while the dollar was still on both lists. Their plan reads 1 000 € and 1 200 €. */
const EARLIER = [
  { ...monthBack(3), takenOn: monthBack(2).firstDay, eur: '9000', planUsd: '1100' },
  { ...monthBack(2), takenOn: monthBack(1).firstDay, eur: '9700.5', planUsd: '1320' },
];

async function settle(person: Person, keepsDollar: boolean) {
  const add = async (path: string, body: object) =>
    ((await (await person.api('POST', path, body)).json()) as { id: string }).id;

  await person.api('GET', '/me');
  await person.api('PATCH', '/me', {
    defaultCurrency: 'EUR',
    reportingCurrencies: ['EUR', 'RUB'],
  });
  const account = (currency: string, amount: string) =>
    add('/accounts', {
      name: `Pocket ${currency}`,
      bank: 'Test provider',
      country: 'PT',
      currency,
      kind: 'bank_account',
      openingBalance: { amount },
    });
  const euros = await account('EUR', '10234.56');
  const roubles = await account('RUB', '50000');
  await add('/expenses', {
    name: 'Invented rent',
    categoryName: 'Invented home',
    amount: '821.45',
    currency: 'EUR',
    period: 'monthly',
    isEssential: true,
    activeFrom: '2024-01-01',
  });
  await add('/budgets', {
    name: 'Invented food',
    monthlyLimit: '178.32',
    currency: 'EUR',
    activeFrom: '2024-01-01',
  });

  const months = EARLIER.map((m) => ({ ...m, id: crypto.randomUUID() }));
  const owner = (id: string) => ({ snapshot_id: id, user_id: person.id });
  await insert(
    'snapshots',
    months.map((m) => ({
      id: m.id,
      user_id: person.id,
      month: m.firstDay,
      kind: 'closed',
      taken_on: m.takenOn,
      planned_outgo_usd: m.planUsd,
    })),
  );
  await insert(
    'snapshot_balances',
    months.flatMap((m) => [
      { ...owner(m.id), account_id: euros, amount: m.eur, currency: 'EUR' },
      { ...owner(m.id), account_id: roubles, amount: '40000', currency: 'RUB' },
    ]),
  );
  await insert(
    'snapshot_rates',
    months.flatMap((m) => [
      { ...owner(m.id), base: 'EUR', value_in_usd: '1.1' },
      { ...owner(m.id), base: 'RUB', value_in_usd: '0.011' },
    ]),
  );

  if (!keepsDollar) await person.api('DELETE', '/me/currencies/USD');
}

/** A phone of the person's own, signed in. Playwright closes it with the browser of the test. */
async function phone(browser: Browser, person: Person) {
  const page = await (await browser.newContext()).newPage();
  await page.goto('/sign-in');
  await person.openSession(page);
  return page;
}

test('the plan of a month is the same with the dollar on the list and off it', async ({
  browser,
  person,
  twin,
}) => {
  test.setTimeout(90_000);
  const last = monthBack(1);
  await Promise.all([settle(person, true), settle(twin, false)]);
  // The one difference between them, asserted: without it the test compares two people who are alike anyway.
  const lists = await Promise.all(
    [person, twin].map(async (p) => (await p.api('GET', '/me/currencies')).text()),
  );
  expect(lists.map((list) => list.includes('"USD"'))).toEqual([true, false]);

  const pages = await Promise.all([phone(browser, person), phone(browser, twin)]);

  /** Opens the same address for both, waits for what the screen is about, and compares every word on it. */
  const same = async (path: string | null, ready: string, holds: string | RegExp) => {
    await Promise.all(
      pages.map(async (page) => {
        if (path) await page.goto(path);
        await expect(page.locator(ready).first()).toContainText(holds);
        await expect(page.locator('main [aria-busy="true"]')).toHaveCount(0);
      }),
    );
    // Asked again until both have drawn: the picture of a month writes its scale a moment after the figures.
    await expect(async () => {
      const [one, other] = await Promise.all(pages.map((page) => page.locator('main').innerText()));
      expect(one!.length).toBeGreaterThan(40);
      expect(other).toBe(one);
    }).toPass({ timeout: 10_000 });
  };

  // Closed earlier, never closed again: 1 320 $ frozen at 1.1 is 1 200 €.
  await same(`/results/${EARLIER[1]!.key}`, '[data-testid=month-plan]', /1\s200,00/);
  await same('/goals?tab=results', '[data-testid=results-month]', capital(EARLIER[1]!.name));
  await same('/', '[data-testid=dash-saved-amount]', /\d/);
  await same('/plan?tab=expenses', '[data-testid=expenses-planned]', /999,77/);
  await same('/plan?tab=budgets', '#plan-panel', /178,32/);

  // The close: 821.45 + 178.32, to the cent, through dollars and back.
  for (const page of pages) {
    await page.goto('/close');
    await page.getByTestId('close-next').click();
  }
  await same(null, '[data-testid=close-plan]', /999,77/);
  for (const page of pages) {
    await expect(page.getByTestId('close-plan-unpriced')).toHaveCount(0);
    await expect(page.getByTestId('close-submit')).toBeEnabled();
    await page.getByTestId('close-submit').click();
    await expect(page).toHaveURL(new RegExp(`/results/${last.key}$`));
  }
  await same(`/results/${last.key}`, '[data-testid=month-plan]', /999,77/);

  // And what is stored is one figure, not only one picture of it.
  const { data, error } = await client('E2E_SUPABASE_SERVICE_ROLE_KEY')
    .from('snapshots')
    .select('user_id, planned_outgo_usd')
    .eq('month', last.firstDay)
    .in('user_id', [person.id, twin.id]);
  expect(error).toBeNull();
  expect(data).toHaveLength(2);
  expect(data![0]!.planned_outgo_usd).not.toBeNull();
  expect(data![0]!.planned_outgo_usd).toBe(data![1]!.planned_outgo_usd);
});

test('a plan in a currency without a rate is named with the dollar on the list and off it', async ({
  browser,
  person,
  twin,
}) => {
  // In the catalogue, and nobody on a local stack has asked for its rate.
  const code = 'FKP';
  const people = [person, twin];
  await Promise.all([settle(person, true), settle(twin, false)]);
  await insert(
    'user_currencies',
    people.map((p) => ({ user_id: p.id, code })),
  );
  for (const p of people) {
    await p.api('POST', '/budgets', {
      name: 'Invented trip',
      monthlyLimit: '55',
      currency: code,
      activeFrom: '2024-01-01',
    });
    const page = await phone(browser, p);
    await page.goto('/close');
    await page.getByTestId('close-next').click();
    await expect(page.getByTestId('close-plan-unpriced')).toContainText(code);
    // «There was no plan» would be a lie here.
    await expect(page.getByTestId('close-plan')).toHaveText('не посчитать');
    await expect(page.getByTestId('close-submit')).toBeDisabled();
  }
});
