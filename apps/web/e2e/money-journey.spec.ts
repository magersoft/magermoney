import type { Locator, Page } from '@playwright/test';
import { Decimal, SystemClock } from '@magermoney/domain';
import { expect, test, type Person } from './fixtures/local';
import { client } from './support/demo-user';
import { capital, monthBack } from './support/sheet-months';

/**
 * TASK-126: the journal, the plan and the closed month, with every figure worked
 * out here a second time. The sums below are written from CONTEXT.md, on decimals
 * and from the amounts as typed; nothing of the app's own arithmetic is asked.
 */

/** Dollars for one unit, as this person's own rates of today. They win over the shared ones. */
const RATE = { USD: new Decimal(1), EUR: new Decimal('1.1625'), RUB: new Decimal('0.0123') };
type Code = keyof typeof RATE;
const inCode = (amount: Decimal.Value, from: Code, to: Code) =>
  new Decimal(amount).times(RATE[from]).div(RATE[to]);
const sum = (...parts: Decimal.Value[]) =>
  parts.reduce<Decimal>((total, part) => total.plus(part), new Decimal(0));

/** «1 234,50», with nothing before or after that would make it another number. */
function figure(amount: Decimal.Value) {
  const [whole, cents] = new Decimal(amount)
    .toDecimalPlaces(2, Decimal.ROUND_HALF_UP)
    .toFixed(2)
    .split('.') as [string, string];
  const grouped = whole.replace(/\B(?=(\d{3})+$)/g, '\\s');
  return new RegExp(`(?<![\\d,]|\\d\\s)${grouped},${cents}(?!\\d)`);
}
const holds = (place: Locator, amount: Decimal.Value) =>
  expect(place).toContainText(figure(amount));
/** What stands beside the main figure of Home is said in whole units. */
const holdsWhole = (place: Locator, amount: Decimal.Value) => {
  const whole = new Decimal(amount).toFixed(0, Decimal.ROUND_HALF_UP);
  const grouped = whole.replace(/\B(?=(\d{3})+$)/g, '\\s');
  return expect(place).toContainText(new RegExp(`(?<![\\d,]|\\d\\s)${grouped}(?![\\d,]|\\s\\d)`));
};

const admin = () => client('E2E_SUPABASE_SERVICE_ROLE_KEY');
async function insert(table: string, rows: Record<string, unknown>[]) {
  const { error } = await admin().from(table).insert(rows);
  if (error) throw new Error(`Could not seed ${table}`);
}
const add = async (person: Person, path: string, body: object) =>
  ((await (await person.api('POST', path, body)).json()) as { id: string }).id;
const account = (person: Person, name: string, currency: string, amount: string) =>
  add(person, '/accounts', {
    name,
    bank: 'Test provider',
    country: 'PT',
    currency,
    kind: 'bank_account',
    openingBalance: { amount },
  });
const balanceOf = async (person: Person, id: string) =>
  new Decimal(
    (
      (await (await person.api('GET', '/accounts')).json()) as { id: string; balance: string }[]
    ).find((a) => a.id === id)!.balance,
  ).toFixed(2);

async function settle(person: Person) {
  await person.api('GET', '/me');
  await person.api('PATCH', '/me', { defaultCurrency: 'EUR', reportingCurrencies: ['EUR', 'USD'] });
  await insert(
    'rates',
    (['EUR', 'RUB'] as const).map((base) => ({
      user_id: person.id,
      base,
      value: RATE[base].toFixed(),
      date: new SystemClock().today(),
      source: 'manual',
    })),
  );
}
async function open(page: Page, person: Person, path: string) {
  await page.goto('/sign-in');
  await person.openSession(page);
  await page.goto(path);
}

const field = (page: Page) => page.locator('[data-slot="quick-action-amount"] input');
async function confirm(page: Page, form: string) {
  await page.locator('[data-slot="quick-action-confirm"]').click();
  await expect(page.getByTestId(form)).toBeHidden();
}
const pick = (page: Page, row: string, id: string) =>
  page.getByTestId(row).locator('select').selectOption(id);

test('a journal kept by hand adds up in any currency, and what lies under a newer entry stays as it is', async ({
  page,
  person,
}) => {
  await settle(person);
  const daily = await account(person, 'Daily', 'EUR', '1200.10');
  const vault = await account(person, 'Vault', 'USD', '3000');
  const job = await add(person, '/income-sources', {
    name: 'Invented job',
    grossAmount: '900',
    currency: 'USD',
  });
  await open(page, person, `/accounts/${daily}`);
  const card = page.getByTestId('account-card');
  const entries = page.locator('[data-testid^="balance-entry-"]');
  /** The rows of the journal that can be opened. */
  const editable = page.locator('button[data-testid^="balance-entry-"]');

  await holds(card, '1200.10');
  await page.getByTestId('account-record').click();
  await field(page).fill('1180.35');
  await confirm(page, 'balance-form');
  await holds(card, '1180.35');
  await expect(entries).toHaveCount(2);

  // A slip is put right in the entry itself, and only the newest one can be.
  await expect(editable).toHaveCount(1);
  await editable.click();
  await field(page).fill('1175.05');
  await confirm(page, 'balance-form');
  await holds(card, '1175.05');
  await expect(entries).toHaveCount(2);

  await page.getByTestId('account-transfer').click();
  await pick(page, 'transfer-from', daily);
  await pick(page, 'transfer-to', vault);
  await field(page).fill('100.10');
  await page.getByTestId('transfer-received').locator('input').fill('116.37');
  await confirm(page, 'transfer-form');
  const afterTransfer = sum('1175.05', '-100.10');
  await holds(card, afterTransfer);
  await expect(entries).toHaveCount(3);
  await expect(editable).toHaveCount(0);

  await page.goto(`/plan/income/${job}`);
  await page.getByTestId('source-record-inflow').click();
  await field(page).fill('250.25');
  await pick(page, 'inflow-account', daily);
  await page.getByTestId('inflow-credited').locator('input').fill('214.41');
  await confirm(page, 'inflow-form');
  const euros = sum(afterTransfer, '214.41');
  const dollars = sum('3000', '116.37');
  await expect.poll(() => balanceOf(person, daily)).toBe(euros.toFixed(2));
  expect(await balanceOf(person, vault)).toBe(dollars.toFixed(2));

  // The transfer lies under the inflow now: another amount in it would leave the account wrong.
  await page.goto('/transfers');
  await page.locator('[data-testid^="transfer-"]').first().click();
  await field(page).fill('90');
  await page.locator('[data-slot="quick-action-confirm"]').click();
  await expect(page.getByText('По одному из счетов есть более поздний остаток')).toBeVisible();
  expect(await balanceOf(person, daily)).toBe(euros.toFixed(2));
  expect(await balanceOf(person, vault)).toBe(dollars.toFixed(2));

  const total = page.getByTestId('capital-total');
  await page.goto('/');
  await holds(total, sum(euros, inCode(dollars, 'USD', 'EUR')));
  await expect(total).toContainText('€');
  await page.getByTestId('currency-switch').getByRole('button', { name: 'USD' }).click();
  const worth = sum(inCode(euros, 'EUR', 'USD'), dollars);
  await holds(total, worth);
  await page.reload();
  await holds(total, worth);
  await expect(total).toContainText('$');

  // Money nobody has a rate for is named, and is neither a zero nor a part of the sum.
  await insert('user_currencies', [{ user_id: person.id, code: 'FKP' }]);
  await account(person, 'Islands', 'FKP', '500');
  await page.reload();
  await expect(page.getByTestId('dash-unconvertible')).toContainText('FKP');
  await holds(total, worth);
});

test('the plan, a goal, an asset and a closed month come to the figures worked out by hand', async ({
  page,
  person,
}) => {
  await settle(person);
  const sheet = monthBack(2);
  const last = monthBack(1);
  const sheetId = crypto.randomUUID();
  await insert('snapshots', [
    { id: sheetId, user_id: person.id, month: sheet.firstDay, kind: 'legacy', taken_on: null },
  ]);
  await insert(
    'snapshot_totals',
    Object.entries({ EUR: '7000', USD: '8137.5', RUB: '661585.37' }).map(([currency, amount]) => ({
      snapshot_id: sheetId,
      user_id: person.id,
      currency,
      amount,
    })),
  );

  const daily = await account(person, 'Daily', 'EUR', '4321.09');
  const vault = await account(person, 'Vault', 'USD', '2100.55');
  await account(person, 'Old card', 'RUB', '150000.75');
  const goal = await add(person, '/goals', {
    name: 'Invented trip',
    targetAmount: '5000',
    currency: 'EUR',
  });
  await person.api('PATCH', `/accounts/${vault}`, { goalId: goal });
  const car = await add(person, '/assets', {
    name: 'Invented car',
    currency: 'USD',
    countsInTotal: true,
  });
  await person.api('POST', `/assets/${car}/valuations`, { value: '15500.40' });
  await add(person, '/income-sources', {
    name: 'Invented job',
    grossAmount: '3333.33',
    taxRate: '0.06',
    commissionRate: '0.01',
    currency: 'USD',
  });
  const planned = { categoryName: 'Invented home', isEssential: true, activeFrom: '2024-01-01' };
  await add(person, '/expenses', {
    ...planned,
    name: 'Rent',
    amount: '821.45',
    currency: 'EUR',
    period: 'monthly',
  });
  await add(person, '/expenses', {
    ...planned,
    name: 'Insurance',
    amount: '1234.57',
    currency: 'USD',
    period: 'yearly',
  });
  await add(person, '/budgets', {
    name: 'Food',
    monthlyLimit: '178.32',
    currency: 'EUR',
    activeFrom: '2024-01-01',
  });

  const others = sum(inCode('2100.55', 'USD', 'EUR'), inCode('150000.75', 'RUB', 'EUR'));
  const onAccounts = sum('4321.09', others);
  const owned = inCode('15500.40', 'USD', 'EUR');
  // What comes in after tax and commission, and a yearly bill by the month, are both whole cents.
  const income = inCode(
    new Decimal('3333.33').times('0.94').times('0.99').toDecimalPlaces(2),
    'USD',
    'EUR',
  );
  const insurance = new Decimal('1234.57').div(12).toDecimalPlaces(2);
  const outgo = sum('821.45', inCode(insurance, 'USD', 'EUR'), '178.32');

  await open(page, person, '/');
  await holds(page.getByTestId('capital-total'), sum(onAccounts, owned));
  await holdsWhole(page.getByTestId('dash-made'), onAccounts);
  await holdsWhole(page.getByTestId('dash-made'), owned);
  await page.goto('/plan');
  const plan = page.getByTestId('plan-remainder');
  await holds(plan, income.minus(outgo));
  await holds(page.getByTestId('plan-remainder-caption'), outgo);
  await holds(page.getByTestId('plan-remainder-caption'), income);
  await page.getByRole('tab', { name: 'Расходы' }).click();
  await holds(page.getByTestId('expenses-planned'), sum('821.45', inCode(insurance, 'USD', 'EUR')));
  await holds(page.getByTestId('plan-remainder-caption'), outgo);
  await holds(plan, income.minus(outgo));
  await page.goto(`/goals/${goal}`);
  await holds(page.getByTestId('goal-funded'), inCode('2100.55', 'USD', 'EUR'));

  // The close takes the money on the accounts, and not the car.
  await page.goto('/close');
  await page.getByTestId('close-next').click();
  await holds(page.getByTestId('close-now'), onAccounts);
  await holds(page.getByTestId('close-plan'), outgo);
  await page.getByTestId('close-submit').click();
  await expect(page).toHaveURL(new RegExp(`/results/${last.key}$`));
  await holds(page.getByTestId('month-now'), onAccounts);
  await holds(page.getByTestId('month-saved'), onAccounts.minus('7000'));
  const frozen = async () => {
    const { data, error } = await admin()
      .from('snapshots')
      .select('comment, planned_outgo_usd::text, snapshot_balances(amount::text, currency)')
      .eq('user_id', person.id)
      .eq('month', last.firstDay)
      .single();
    if (error) throw new Error('Could not read the closed month');
    const row = data as unknown as {
      comment: string | null;
      planned_outgo_usd: string;
      snapshot_balances: { amount: string; currency: string }[];
    };
    return {
      comment: row.comment,
      planned: new Decimal(row.planned_outgo_usd).toFixed(2),
      balances: row.snapshot_balances
        .map((b) => `${new Decimal(b.amount).toFixed(2)} ${b.currency}`)
        .sort(),
    };
  };
  const plannedUsd = inCode(outgo, 'EUR', 'USD').toFixed(2);
  expect(await frozen()).toEqual({
    comment: null,
    planned: plannedUsd,
    balances: ['150000.75 RUB', '2100.55 USD', '4321.09 EUR'],
  });

  // A balance was wrong. The month is closed again, and says why.
  await person.api('POST', `/accounts/${daily}/balances`, { amount: '4300.02' });
  await page.goto(`/results/${last.key}`);
  await holds(page.getByTestId('month-now'), onAccounts);
  await page.getByTestId('month-retake').click();
  await page.getByTestId('close-next').click();
  const right = sum('4300.02', others);
  await holds(page.getByTestId('close-now'), right);
  await expect(page.getByTestId('close-submit')).toBeDisabled();
  await page.getByTestId('close-comment').fill('A receipt was counted twice');
  await page.getByTestId('close-submit').click();
  await expect(page).toHaveURL(new RegExp(`/results/${last.key}$`));
  await holds(page.getByTestId('month-now'), right);
  await expect(page.getByTestId('month-comment')).toHaveText('A receipt was counted twice');
  expect(await frozen()).toEqual({
    comment: 'A receipt was counted twice',
    planned: plannedUsd,
    balances: ['150000.75 RUB', '2100.55 USD', '4300.02 EUR'],
  });

  // Home and Итоги both know the new figure, and the sheet's month has no more than it was given.
  await page.goto('/');
  await holds(page.getByTestId('capital-total'), sum(right, owned));
  await holdsWhole(page.getByTestId('dash-saved-amount'), right.minus('7000'));
  await page.goto('/goals?tab=results');
  // The month before kept no rates, so what of the change is saving and what is rates is not told.
  await page.getByTestId('capital-history').getByTestId('month-prev').click();
  await holds(page.getByTestId('history-total'), right);
  await holds(page.getByTestId('history-since'), right.minus('7000'));
  await expect(page.getByTestId('history-unsplit-why')).toBeVisible();
  const months = page.getByTestId('results-month');
  await expect(months).toHaveCount(2);
  await holds(months.first(), right.minus('7000'));
  await expect(months.last()).toContainText(capital(sheet.name));
  await months.last().click();
  await expect(page).toHaveURL(new RegExp(`/results/${sheet.key}$`));
  await expect(page.getByTestId('month-sheet')).toBeVisible();
  await holds(page.getByTestId('month-now'), '7000');
  for (const kept of ['month-retake', 'month-inflows', 'month-plan', 'month-saved'])
    await expect(page.getByTestId(kept)).toHaveCount(0);
});
