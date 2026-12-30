import type { Page } from '@playwright/test';
import { expect, test, type Person } from './fixtures/local';
import { closedAt, dayOf, inDays, otherPhone } from './support/spends';

/**
 * The Budgets tab, a Budget and a Spend against the real API: what is said before a press
 * is what the Account holds after it. The examples are those of
 * docs/design/budget-spending.md; the days are counted from today.
 */
test.use({ hasTouch: true, reducedMotion: 'reduce', serviceWorkers: 'block' });

/** A card of $1 412,90 written four days ago, a month closed `closed` days ago, a Budget of $300. */
async function world(person: Person, api: string, closed = inDays(-5)) {
  await person.api('PATCH', '/me', { defaultCurrency: 'USD', reportingCurrencies: ['USD'] });
  const card = await person.createAccount('Card', inDays(-6).toISOString());
  const month = await closedAt(person, closed, [
    { account: card.id, amount: '1500', currency: 'USD' },
  ]);
  const phone = otherPhone(person, api, card.id);
  await phone.write('1412.90', inDays(-4));
  const made = await person.api('POST', '/budgets', {
    name: 'Restaurants',
    monthlyLimit: '300',
    currency: 'USD',
    activeFrom: '2024-01-01',
  });
  const { id: budget } = (await made.json()) as { id: string };
  return { card: card.id, month, phone, budget };
}
async function enter(page: Page, person: Person, path: string) {
  await page.goto('/sign-in');
  await person.openSession(page);
  await page.goto(path);
}
const amount = (page: Page) => page.getByTestId('spend-amount').locator('input');
const promise = (page: Page) => page.getByTestId('spend-promise');
const quick = (page: Page) => page.locator('[data-slot="quick-action-amount"] input');
/** After an answer moved what is under the finger, a person looks before pressing again. */
const look = (page: Page) => page.waitForTimeout(700);

test('a Spend is found from the tab, corrected and deleted, and the Account does what was said', async ({
  page,
  person,
  environment,
}) => {
  const { card, phone, budget } = await world(person, environment.api);
  const made = await phone.spend('18', { budgetId: budget });
  expect(await phone.balance()).toBe(1394.9);
  await enter(page, person, '/plan?tab=budgets');
  await expect(page.getByTestId('budgets-left')).toContainText('282');
  await expect(page.getByTestId('budgets-recorded')).toContainText('18');

  await page.getByTestId(`budget-row-${budget}`).click();
  await expect(page.getByTestId('budget-left')).toContainText('282');
  await page.getByTestId(`spend-row-${made.id}`).click();
  await amount(page).fill('45');
  await expect(promise(page)).toContainText('1 367,90');
  await page.getByTestId('form-submit').click();
  await expect(page).toHaveURL(new RegExp(`/plan/budgets/${budget}$`));
  await expect(page.getByTestId('budget-left')).toContainText('255');
  expect(await phone.balance()).toBe(1367.9);

  await look(page);
  await page.getByTestId(`spend-row-${made.id}`).click();
  await page.getByTestId('spend-delete').click();
  await expect(page.getByTestId('spend-delete-question')).toContainText('1 412,90');
  await page.getByTestId('spend-delete-confirm').click();
  await expect(page.getByTestId('spends-none')).toBeVisible();
  await expect(page.getByTestId('budget-left')).toContainText('300');
  expect(await phone.balance()).toBe(1412.9);

  await page.goto(`/accounts/${card}`);
  const rows = page.locator('[data-testid^="balance-entry-"]');
  await expect(rows.filter({ hasText: 'Удалённая трата' })).toHaveCount(3);
  await expect(page.locator('main a[href*="/plan/spends/"]')).toHaveCount(0);
});

test('Spends without a Budget open from the tab, even with no Budget at all, until none is left', async ({
  page,
  person,
  environment,
}) => {
  const { phone, budget } = await world(person, environment.api);
  const first = await phone.spend('30', { budgetId: budget });
  const past = await phone.spend('7', { spentOn: dayOf(inDays(-20)), way: 'counted' });
  await enter(page, person, `/plan/budgets/${budget}/edit`);
  await page.getByTestId('budget-delete').click();
  await expect(page.getByTestId('budget-delete-question')).toContainText('1 трата на $ 30,00');
  await page.getByTestId('budget-delete-confirm').click();

  await expect(page.getByTestId('budgets-empty')).toBeVisible();
  await page.getByTestId('spends-loose').click();
  await expect(page.getByTestId('loose-spends')).toBeVisible();
  for (const { id } of [first, past]) {
    await look(page);
    await page.getByTestId(`spend-row-${id}`).click();
    await page.getByTestId('spend-delete').click();
    await page.getByTestId('spend-delete-confirm').click();
    await expect(page.getByTestId(`spend-row-${id}`)).toHaveCount(0);
    await expect(page).toHaveURL(/\/plan\/budgets\/none$/);
  }
  expect(await phone.balance()).toBe(1412.9);
  await page.goto('/plan?tab=budgets');
  await expect(page.getByTestId('budgets-empty')).toBeVisible();
  await expect(page.getByTestId('spends-loose')).toHaveCount(0);
});

const refuse = (page: Page, list: RegExp) =>
  page.route(list, (route) =>
    route.request().method() === 'GET'
      ? route.fulfill({ status: 500, json: { error: { code: 'INTERNAL', message: 'x' } } })
      : route.fallback(),
  );

test('what is without a Budget goes by the Spends of the period, whatever its history says', async ({
  page,
  person,
  environment,
}) => {
  const { phone, budget } = await world(person, environment.api);
  await phone.spend('30', { budgetId: budget });
  await phone.spend('10');
  await enter(page, person, '/plan?tab=budgets');
  await expect(page.getByTestId('spends-loose')).toContainText('10,00');
  /* Heard in the order it is seen, the bar and the letter of the icon left out. */
  await expect(page.getByTestId(`budget-row-${budget}`)).toHaveAccessibleName(
    /^Restaurants\s*из \$\s*300,00\s*осталось\s*270,00\s*\$$/,
  );
  await phone.spend('44', { way: 'counted' });
  await refuse(page, /\/spends\?.*budgetId=none/);
  await page.reload();
  await expect(page.getByTestId('spends-loose')).toContainText('54,00');
  await expect(page.getByTestId('spends-error')).toHaveCount(0);
});

test('without the closes there is the way to the Spends without a Budget, and no day or sum', async ({
  page,
  person,
  environment,
}) => {
  const { phone } = await world(person, environment.api);
  await phone.spend('80', { spentOn: dayOf(inDays(-9)), way: 'counted' });
  await phone.spend('10');
  await refuse(page, /\/snapshots(\?|$)/);
  await enter(page, person, '/plan?tab=budgets');
  await expect(page.getByTestId('spends-error')).toBeVisible();
  await expect(page.getByTestId('spends-loose')).toHaveText('Траты без бюджета');
  await expect(page.getByRole('button', { name: 'Повторить' })).toHaveCount(1);
  await page.unrouteAll();
  await page.getByRole('button', { name: 'Повторить' }).click();
  await expect(page.getByTestId('spends-loose')).toContainText('10,00');
});

test('an Account another phone has moved shows the new number and asks again', async ({
  page,
  person,
  environment,
}) => {
  const { phone, budget } = await world(person, environment.api);
  const made = await phone.spend('18', { budgetId: budget });
  await enter(page, person, `/plan/spends/${made.id}/edit`);
  await amount(page).fill('45');
  await expect(promise(page)).toContainText('1 367,90');
  await phone.spend('10');
  await page.getByTestId('form-submit').click();
  await expect(page.getByTestId('form-words')).toContainText('Остаток на счёте изменился');
  await expect(promise(page)).toContainText('1 357,90');
  await expect(amount(page)).toHaveValue('45');
  expect(await phone.balance()).toBe(1384.9);
  await look(page);
  await page.getByTestId('form-submit').click();
  await expect(page.getByTestId('spend-form')).toHaveCount(0);
  expect(await phone.balance()).toBe(1357.9);
});

test('a balance its Spends go by is not deleted but corrected, and one without them goes as before', async ({
  page,
  person,
  environment,
}) => {
  const { card, phone, budget } = await world(person, environment.api);
  const made = await phone.spend('18', { budgetId: budget });
  await enter(page, person, `/accounts/${card}`);

  /* C5: only a quick Spend, then a balance by hand and «Undo». */
  await page.getByTestId('account-record').click();
  await quick(page).fill('1300');
  await page.locator('[data-slot="quick-action-confirm"]').click();
  await expect(page.getByTestId('distribution')).toBeVisible();
  await look(page);
  await page.getByRole('button', { name: 'Отменить' }).click();
  await expect(page.getByText('Запись отменена')).toBeVisible();
  await expect.poll(() => phone.balance()).toBe(1394.9);

  /* C4: the Spend is corrected after the balance, which takes it in. */
  const { id } = await phone.write('1300');
  await phone.correct(made, { amount: '45' });
  expect(await phone.balance()).toBe(1300);
  await page.reload();
  await page.getByTestId(`balance-entry-${id}`).click();
  await page.getByTestId('balance-delete').click();
  await page.getByTestId('balance-delete-confirm').click();
  await expect(page.getByTestId('balance-refused')).toContainText('удалить его нельзя');
  /* However long the sheet is, what to do instead is where the person is taken. */
  await expect(page.getByTestId('balance-instead')).toBeFocused();
  await expect(page.getByTestId('balance-instead')).toBeInViewport({ ratio: 1 });
  await look(page);
  await page.getByTestId('balance-instead').click();
  await quick(page).fill('1320');
  await page.locator('[data-slot="quick-action-confirm"]').click();
  await expect(page.locator('[data-slot="quick-action-sheet"]')).toHaveCount(0);
  expect(await phone.balance()).toBe(1320);
});

test('a month closed again says that its Spends go to it, and the Limits start over', async ({
  page,
  person,
  environment,
}) => {
  const { month, phone, budget } = await world(
    person,
    environment.api,
    new Date(Date.now() - 3_600_000),
  );
  await phone.spend('18', { budgetId: budget });
  await enter(page, person, '/plan?tab=budgets');
  await expect(page.getByTestId('budgets-left')).toContainText('282');
  await page.goto(`/close?retake=${month}&step=result`);
  await expect(page.getByTestId('close-spends')).toHaveText(
    'Траты, записанные до сих пор, уйдут в закрытый месяц. Лимиты начнутся заново.',
  );
  await page.getByTestId('close-comment').fill('Again');
  await page.getByTestId('close-submit').click();
  await expect(page).toHaveURL(/\/results\//);
  await page.goto('/plan?tab=budgets');
  await expect(page.getByTestId('budgets-left')).toContainText('300');
  expect(await phone.balance()).toBe(1394.9);
});

test('while the server only reads Spends, that is said and what was typed stays', async ({
  page,
  person,
  environment,
}) => {
  const { phone, budget } = await world(person, environment.api);
  const made = await phone.spend('18', { budgetId: budget });
  await page.route(/\/spends\/[^/?]+$/, (route) =>
    ['PATCH', 'DELETE'].includes(route.request().method())
      ? route.fulfill({
          status: 503,
          headers: { 'access-control-allow-origin': '*' },
          json: { code: 'spends_read_only', message: 'no' },
        })
      : route.fallback(),
  );
  await enter(page, person, `/plan/spends/${made.id}/edit`);
  await amount(page).fill('45');
  await page.getByTestId('form-submit').click();
  await expect(page.getByTestId('form-words')).toContainText('Сейчас траты можно только смотреть');
  await expect(amount(page)).toHaveValue('45');
  expect(await phone.balance()).toBe(1394.9);
});
