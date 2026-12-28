import { SystemClock } from '@magermoney/domain';
import { client } from './support/demo-user';
import { expect, test } from './fixtures/local';

test('sign in, see home, switch currency', async ({ page, person }) => {
  await person.api('GET', '/me');

  // The <select> options of this app are labelled "<name> · <balance>
  // <currency>" (accounts) or by the source name (inflows), so an option is
  // matched as a substring rather than an exact label; the installed
  // @playwright/test types accept only a string label, not RegExp, so the
  // matching option is found via its text and selected by value.
  const selectByText = async (select: ReturnType<typeof page.getByTestId>, name: string) => {
    const value = await select.locator('option', { hasText: name }).getAttribute('value');
    await select.selectOption(value!);
  };

  await page.goto('/sign-in');
  await person.openSession(page);
  await page.goto('/');
  // Nothing is there yet, so Home first asks its questions. They can all be left for later.
  await expect(page).toHaveURL(/\/start\/currencies$/);
  await page.getByTestId('first-run-skip').click();
  await expect(page).toHaveURL(/\/$/);

  const admin = client('E2E_SUPABASE_SERVICE_ROLE_KEY');
  // Give only this person a Rate. The shared stack needs no cron or external rate provider.
  const { error } = await admin.from('rates').insert({
    user_id: person.id,
    base: 'EUR',
    date: new SystemClock().today(),
    source: 'manual',
    value: '1.16',
  });
  expect(error === null).toBe(true);
  await page.goto('/');
  await expect(page.getByTestId('dash-accounts-empty')).toBeVisible();

  // New profiles default to EUR (spec §1); switch to USD so the totals
  // checked below can be compared against the accounts' own currency
  // without a conversion in the way. The final step switches back to EUR.
  await page.getByTestId('currency-switch').getByRole('button', { name: 'USD' }).click();

  // Create two accounts through the form.
  for (const [name, , opening] of [
    ['Alfa', 'USD', '100'],
    ['Beta', 'USD', '0'],
  ] as const) {
    await page.goto('/accounts/new');
    await page.getByTestId('form-name').locator('input').fill(name);
    await page.getByTestId('form-bank').locator('input').fill(name);
    // The country is a combobox: tap the row that says «Страна», search, pick.
    const country = page.getByRole('button', { name: /^Страна/ });
    await country.click();
    await page.getByRole('combobox', { name: 'Страна или код' }).fill('Россия');
    await page.getByRole('option', { name: 'Россия' }).click();
    await expect(country).toContainText('Россия');
    // A new account begins in the main currency, the euro, whatever amounts are shown in.
    const currency = page.getByTestId('form-currency');
    await expect(currency.getByTestId('currency-value')).toHaveText('EUR');
    await currency.getByTestId('currency-trigger').click();
    await page.getByRole('option', { name: 'USD' }).click();
    await expect(currency.getByTestId('currency-value')).toHaveText('USD');
    await page.getByTestId('form-opening').locator('input').fill(opening);
    await page.getByTestId('form-submit').click();
    await expect(page.getByTestId('account-name')).toHaveText(name);
  }

  // Record a balance on Beta from its detail page. The balance is the amount
  // on the account's card, formatted the Russian way: «10,00 $», and a group
  // separator that Playwright's whitespace normalisation reads as a space.
  const accountCard = page.getByTestId('account-card');
  await page.getByTestId('account-record').click();
  const balance = page.getByTestId('balance-form');
  await balance.locator('[data-slot="quick-action-amount"] input').fill('10');
  await balance.locator('[data-slot="quick-action-confirm"]').click();
  await expect(balance).toBeHidden();
  await expect(accountCard).toContainText('10,00 $');

  // Transfer 40 from Alfa to Beta; the total stays 110, Beta shows 50.
  await page.getByTestId('account-transfer').click();
  const transfer = page.getByTestId('transfer-form');
  await selectByText(transfer.getByTestId('transfer-from').locator('select'), 'Alfa');
  await selectByText(transfer.getByTestId('transfer-to').locator('select'), 'Beta');
  await transfer.locator('[data-slot="quick-action-amount"] input').fill('40');
  await transfer.locator('[data-slot="quick-action-confirm"]').click();
  await expect(transfer).toBeHidden();
  await expect(accountCard).toContainText('50,00 $');
  await page.goto('/');
  await expect(page.getByTestId('capital-total')).toContainText('110');

  // Phase 3: an income source, then an inflow credited to Beta.
  await page.goto('/plan/income/new');
  const source = page.getByTestId('source-form');
  await source.getByRole('textbox', { name: 'Название', exact: true }).fill('Job');
  await source.getByTestId('source-gross').locator('input').fill('3000');
  const sourceCurrency = source.getByRole('button', { name: /^Валюта/ });
  await sourceCurrency.click();
  await page.getByRole('combobox', { name: 'Название или код' }).fill('USD');
  await page.getByRole('option', { name: 'Доллар США' }).click();
  await expect(sourceCurrency).toContainText('USD');
  await source.getByTestId('form-submit').click();
  // A saved source opens its own screen. `/plan` alone would already match the
  // form's URL and let the next `goto` cut the save off.
  await expect(page).toHaveURL(/\/plan\/income\/[0-9a-f-]{36}$/);

  // An inflow is written from the «+» sheet, in its «Поступление» segment.
  await page.goto('/');
  await page
    .getByRole('navigation', { name: 'Основная навигация' })
    .getByRole('button', { name: 'Добавить' })
    .click();
  await page
    .getByRole('radiogroup', { name: 'Что записываем' })
    .getByRole('radio', { name: 'Поступление' })
    .click();
  const inflow = page.getByTestId('inflow-form');
  await selectByText(inflow.getByTestId('inflow-source').locator('select'), 'Job');
  await inflow.locator('[data-slot="quick-action-amount"] input').fill('1000');
  await selectByText(inflow.getByTestId('inflow-account').locator('select'), 'Beta');
  await inflow.locator('[data-slot="quick-action-confirm"]').click();
  // The total changes optimistically. Wait for the save before navigating away.
  await expect(inflow).toBeHidden();

  // Home counts it as this month's income, and total capital grew by the credit: 110 -> 1110.
  await expect(page.getByTestId('dash-stat-income')).toContainText('1 000,00 $');
  await expect(page.getByTestId('capital-total')).toContainText('1 110,00 $');

  // And the Account's own balance grew: Beta held 50.
  // The accounts list groups by provider, and this account's bank is its own
  // name, so an exact-text match finds the group heading — which is not a
  // link. The row itself is matched by role: its accessible name is the whole
  // lockup ("USD Beta Счёт … 1 050,00 $ USD"), so 'Beta' is a substring of the
  // Beta row's name and of no other row's.
  await page.goto('/accounts');
  await page.getByRole('link', { name: 'Beta' }).first().click();
  await expect(accountCard).toContainText('1 050,00 $');
  await page.goto('/');

  // The display currency switch still converts everything.
  await page.getByTestId('currency-switch').getByRole('button', { name: 'EUR' }).click();
  await expect(page.getByTestId('capital-total')).toContainText('€');
});
