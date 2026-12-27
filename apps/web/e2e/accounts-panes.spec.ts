import type { Page } from '@playwright/test';
import { expect, test, type Person } from './fixtures/local';

/**
 * The accounts and an account beside them, in a real browser
 * (docs/design/direction.md, «Раскладка 1440»): what depends on the width of
 * the window, on where focus is and on the history of the tab.
 */
const WIDE = { width: 1440, height: 900 };
const PHONE = { width: 390, height: 844 };

async function threeAccounts(page: Page, person: Person) {
  await person.api('PATCH', '/me', { defaultCurrency: 'USD' });
  const add = async (name: string, bank: string, currency: string) => {
    const made = await person.api('POST', '/accounts', {
      name,
      bank,
      country: 'PT',
      currency,
      kind: 'bank_account',
      openingBalance: { amount: '734.29' },
    });
    return ((await made.json()) as { id: string }).id;
  };
  const ids = [
    await add('First pocket', 'Provider one', 'USD'),
    await add('Second pocket', 'Provider two', 'EUR'),
    await add('Third pocket', 'Provider two', 'USD'),
  ];
  await page.goto('/sign-in');
  await person.openSession(page);
  return ids;
}

const list = (page: Page) => page.getByTestId('accounts-list');
const card = (page: Page) => page.getByTestId('account-card');
const row = (page: Page, id: string) => page.getByTestId(`account-row-${id}`);
const overflow = (page: Page) =>
  page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);

/** What can be stood on inside the screen, by what it is called and where it leads. */
const stops = (page: Page) =>
  page
    .locator('main')
    .locator('a[href], button')
    .evaluateAll((all) =>
      all
        .filter((el) => el.checkVisibility())
        .map((el) => el.getAttribute('href') ?? el.getAttribute('data-testid') ?? el.textContent),
    );

test('a wide window keeps the list beside the account that is chosen in it', async ({
  page,
  person,
}) => {
  await page.setViewportSize(WIDE);
  const [, second, third] = (await threeAccounts(page, person)) as [string, string, string];
  await page.goto('/accounts');

  // Nothing chosen: the first of the list is open, and the address is still the list's.
  await expect(card(page)).toBeVisible();
  await expect(list(page)).toBeVisible();
  await expect(page).toHaveURL(/\/accounts$/);
  await expect(page.locator('main [aria-current="true"]')).toHaveCount(1);
  await expect(page.locator('main h1')).toHaveCount(1);
  expect(await page.locator('main canvas').count()).toBeLessThanOrEqual(1);

  // Chosen from the keyboard: focus goes to the account's name, the list does not go anywhere.
  await row(page, second).focus();
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(new RegExp(`/accounts/${second}$`));
  await expect(card(page)).toContainText('Second pocket');
  await expect(row(page, second)).toHaveAttribute('aria-current', 'true');
  await expect(page.locator('main h1')).toHaveText(/Second pocket/);
  await expect(page.locator('main h1')).toBeFocused();
  // (From the keyboard again: Safari does not put focus on a link that is clicked.)
  await row(page, third).focus();
  await page.keyboard.press('Enter');
  await expect(card(page)).toContainText('Third pocket');
  await expect(page.locator('main [data-slot="relief-stage"]')).toHaveCount(1);
  expect(await page.locator('main canvas').count()).toBeLessThanOrEqual(1);
  const all = await stops(page);
  expect(all.length).toBeGreaterThan(3);
  expect(all.filter((stop, i) => all.indexOf(stop) !== i)).toEqual([]);

  // Back by one step at a time, and focus is on the line the person left by.
  await page.goBack();
  await expect(card(page)).toContainText('Second pocket');
  await expect(row(page, third)).toBeFocused();
  await page.goBack();
  await expect(page).toHaveURL(/\/accounts$/);
  await expect(row(page, second)).toBeFocused();
  await expect(list(page)).toBeVisible();
});

test('a direct link and a change of width keep the account that is open', async ({
  page,
  person,
}) => {
  await page.setViewportSize(WIDE);
  const [first, second] = (await threeAccounts(page, person)) as [string, string, string];
  await page.goto(`/accounts/${second}`);
  await expect(card(page)).toContainText('Second pocket');
  await expect(row(page, second)).toHaveAttribute('aria-current', 'true');

  // The window gets narrow with a sheet open and something typed in it.
  await page.getByTestId('account-record').click();
  const amount = page.getByRole('dialog').getByRole('textbox').first();
  await amount.fill('41');
  await page.setViewportSize(PHONE);
  await expect(list(page)).toHaveCount(0);
  await expect(amount).toHaveValue('41');
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(card(page)).toContainText('Second pocket');
  await expect(page).toHaveURL(new RegExp(`/accounts/${second}$`));

  // Closing it on the phone leads to the list, and the list alone.
  await page.getByTestId('nav-back').click();
  await expect(page).toHaveURL(/\/accounts$/);
  await expect(list(page)).toBeVisible();
  await expect(card(page)).toHaveCount(0);

  // And wide again: the two of them, the first open.
  await page.setViewportSize(WIDE);
  await expect(card(page)).toBeVisible();
  await expect(row(page, first)).toBeVisible();
  await expect(page.locator('main [aria-current="true"]')).toHaveCount(1);
});

test('neither the list nor an account leaves the screen at any width', async ({ page, person }) => {
  const [, second] = (await threeAccounts(page, person)) as [string, string, string];
  for (const path of ['/accounts', `/accounts/${second}`]) {
    await page.setViewportSize(PHONE);
    await page.goto(path);
    await expect(path === '/accounts' ? list(page) : card(page)).toBeVisible();
    for (const width of [320, 390, 768, 1024, 1440]) {
      await page.setViewportSize({ width, height: 800 });
      await expect(list(page)).toHaveCount(width >= 1024 || path === '/accounts' ? 1 : 0);
      await expect(card(page)).toHaveCount(width >= 1024 || path !== '/accounts' ? 1 : 0);
      expect(await overflow(page), `${path} at ${width}`).toBe(0);
    }
  }
});
