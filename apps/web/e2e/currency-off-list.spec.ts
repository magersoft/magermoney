import type { Page } from '@playwright/test';
import { expect, test, type Person } from './fixtures/local';

/**
 * A currency taken off the list on another device while this one still offers
 * it, or still holds a record in it (TASK-148, ADR 0006).
 */
const REFUSED = 'Этой валюты нет в вашем списке. Добавьте её в настройках или выберите другую.';

const signedIn = async (page: Page, person: Person, path: string) => {
  await page.goto('/sign-in');
  await person.openSession(page);
  await page.goto(path);
};
const listOf = async <T>(person: Person, path: string) =>
  (await (await person.api('GET', path)).json()) as T[];

test('a form says the currency has left the list, and offers the ones there are', async ({
  page,
  person,
}) => {
  await person.api('POST', '/me/currencies', { code: 'GEL' });
  await signedIn(page, person, '/goals/new');
  const currency = page.getByTestId('goal-currency');
  await page.getByTestId('goal-name').locator('input').fill('Copper kettle');
  await currency.getByTestId('currency-trigger').click();
  await page.getByTestId('currency-option-GEL').click();
  await page.getByTestId('goal-target').locator('input').fill('250');
  await person.api('DELETE', '/me/currencies/GEL');

  const posts: string[] = [];
  page.on('request', (request) => {
    if (request.method() === 'POST' && request.url().endsWith('/goals')) posts.push(request.url());
  });
  const listed = page.waitForResponse(
    (r) => r.url().endsWith('/me/currencies') && r.request().method() === 'GET',
  );
  const save = page.locator('main form button[type="submit"]');
  await save.click();
  await expect(page.getByText(REFUSED)).toBeVisible();
  // The refusal is final: it is not sent again by itself, and what was typed is still here.
  await listed;
  expect(posts).toHaveLength(1);
  await expect(page.getByTestId('goal-name').locator('input')).toHaveValue('Copper kettle');
  await expect(page.getByTestId('goal-target').locator('input')).toHaveValue('250');
  expect(await listOf(person, '/goals')).toEqual([]);

  await currency.getByTestId('currency-trigger').click();
  await expect(page.getByTestId('currency-option-EUR')).toBeVisible();
  await expect(page.getByTestId('currency-option-GEL')).toHaveCount(0);
  await page.getByTestId('currency-option-EUR').click();
  await save.click();
  await expect(page).not.toHaveURL(/\/goals\/new$/);
  expect(await listOf(person, '/goals')).toMatchObject([
    { name: 'Copper kettle', currency: 'EUR' },
  ]);
});

const field = (page: Page) => page.locator('[data-slot="quick-action-amount"]');
const confirm = (page: Page) => page.locator('[data-slot="quick-action-confirm"]');
/** 100 typed for a source in lari. */
async function typeInLari(page: Page, person: Person) {
  await person.api('POST', '/me/currencies', { code: 'GEL' });
  const source = (await (
    await person.api('POST', '/income-sources', {
      name: 'Lessons',
      grossAmount: '1000',
      currency: 'GEL',
    })
  ).json()) as { id: string };
  await signedIn(page, person, `/plan/income/${source.id}`);
  await page.getByTestId('source-record-inflow').click();
  await field(page).locator('input').fill('100');
  return source.id;
}
/** Elsewhere the source moves to euros, and nothing seems to hold the lari any more. */
async function moveToEuros(person: Person, sourceId: string) {
  await person.api('PATCH', `/income-sources/${sourceId}`, { currency: 'EUR' });
  await person.api('DELETE', '/me/currencies/GEL');
}
const refusedOffline = async (page: Page, person: Person) => {
  const sourceId = await typeInLari(page, person);
  await page.context().setOffline(true);
  await confirm(page).click();
  await expect(page.getByTestId('inflow-form')).toBeHidden();
  await moveToEuros(person, sourceId);
  await page.context().setOffline(false);
  // «Kept on the device» lies over the notice for a few seconds, and takes a press that comes as it arrives.
  await expect(page.locator('[data-sonner-toast]')).toHaveCount(0);
  await page.getByTestId('unsaved-notice').click();
};
const inflowsOf = async (person: Person) =>
  (await listOf<{ amount: string; currency: string }>(person, '/inflows')).map(
    ({ amount, currency }) => `${Number(amount)} ${currency}`,
  );
/** The field is empty, says what it held, and nothing goes out until the amount is said in euros. */
async function sayInEuros(page: Page, person: Person) {
  await expect(field(page)).toContainText(/100,00\sGEL\. Введите её в EUR/);
  await expect(field(page).locator('input')).toHaveValue('');
  await confirm(page).click();
  await expect(field(page)).toContainText(/100,00\sGEL/);
  expect(await inflowsOf(person)).toEqual([]);
  await field(page).locator('input').fill('33');
  await expect(field(page)).not.toContainText('GEL');
  await confirm(page).click();
  await expect(page.getByTestId('inflow-form')).toBeHidden();
  expect(await inflowsOf(person)).toEqual(['33 EUR']);
}

test('putting a refused inflow right does not turn lari into euros', async ({ page, person }) => {
  await refusedOffline(page, person);
  await page.locator('[data-testid^="unsaved-fix-"]').click();
  await sayInEuros(page, person);
  await expect(page.getByTestId('unsaved-notice')).toHaveCount(0);
});

test('a form over a source that has moved learns it from the refusal', async ({ page, person }) => {
  const sourceId = await typeInLari(page, person);
  await moveToEuros(person, sourceId);
  await confirm(page).click();
  await expect(page.getByText(REFUSED)).toBeVisible();
  await sayInEuros(page, person);
});

test('an inflow made offline is refused, kept, and sent once the currency is back', async ({
  page,
  person,
}) => {
  await refusedOffline(page, person);
  const card = page.getByTestId('unsaved-sheet').locator('li');
  await expect(card).toHaveCount(1);
  await expect(card).toContainText(REFUSED);
  await expect(card).toContainText('100');
  expect(await listOf(person, '/inflows')).toEqual([]);

  // Refused again as long as nothing has changed, and still not lost.
  const retry = card.locator('[data-testid^="unsaved-retry-"]');
  await retry.click();
  await expect(retry).toBeEnabled();
  await expect(card).toContainText(REFUSED);
  expect(await listOf(person, '/inflows')).toEqual([]);

  await person.api('POST', '/me/currencies', { code: 'GEL' });
  await retry.click();
  await expect(card).toHaveCount(0);
  expect(await inflowsOf(person)).toEqual(['100 GEL']);
});
