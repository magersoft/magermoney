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

/** Three accounts in dollars, so that a bound of 500 leaves out the first one of the list. */
async function byAmount(page: Page, person: Person, more = 0) {
  await page.setViewportSize(WIDE);
  await person.api('PATCH', '/me', { defaultCurrency: 'USD' });
  const ids: string[] = [];
  const amounts = ['600', '900', '100', ...Array.from({ length: more }, () => '5')];
  for (const [i, amount] of amounts.entries()) {
    const made = await person.api('POST', '/accounts', {
      name: `Pocket ${i + 1}`,
      bank: `Provider ${i + 1}`,
      country: 'PT',
      currency: 'USD',
      kind: 'bank_account',
      openingBalance: { amount },
    });
    ids.push(((await made.json()) as { id: string }).id);
  }
  await page.goto('/sign-in');
  await person.openSession(page);
  await page.goto('/accounts');
  await expect(card(page)).toContainText('Pocket 1');
  return ids as [string, string, string, ...string[]];
}
const amountField = (page: Page) => page.locator('[data-slot="quick-action-amount"] input');
async function typeAmount(page: Page, amount: string, sheet: 'record' | 'transfer' = 'record') {
  await page.getByTestId(`account-${sheet}`).click();
  await amountField(page).fill(amount);
}
async function atLeast(page: Page, min: string) {
  await page.getByTestId('accounts-filter-open').click();
  await page.getByTestId('filter-min').locator('input').fill(min);
  await page.getByTestId('filter-apply').click();
  await expect(page.getByTestId('accounts-filter-sheet')).toHaveCount(0);
}
/** The person comes back to the window, and it asks the server again. */
async function comeBack(page: Page) {
  const heard = page.waitForResponse(
    (r) => new URL(r.url()).pathname === '/accounts' && r.request().method() === 'GET',
  );
  await page.evaluate(() => {
    /* More than a minute later: a younger answer is not asked for again. */
    const now = Date.now;
    Date.now = () => now.call(Date) + 61_000;
    document.dispatchEvent(new Event('visibilitychange', { bubbles: true }));
  });
  await heard;
}
const save = (page: Page) => page.locator('[data-slot="quick-action-confirm"]').click();
/** Focus is on something of the screen: neither lost to the page nor to the whole of its main part. */
const focusStands = (page: Page) =>
  expect
    .poll(() =>
      page.evaluate(() => /^(BODY|MAIN)$/.test(document.activeElement?.tagName ?? 'BODY')),
    )
    .toBe(false);

for (const sheet of ['record', 'transfer'] as const)
  test(`an account archived on another device keeps the ${sheet} sheet and the amount in it`, async ({
    page,
    person,
  }) => {
    const [first] = await byAmount(page, person);
    await typeAmount(page, '4321', sheet);
    await person.api('POST', `/accounts/${first}/archive`);
    await comeBack(page);
    await expect(row(page, first)).toHaveCount(1);
    await expect(page.locator('#archived-accounts')).toHaveCount(1);
    await expect(amountField(page)).toHaveValue(/^4\s?321$/);
    await expect(card(page)).toContainText('Pocket 1');
  });

test('an account deleted on another device keeps the amount and says that it is gone', async ({
  page,
  person,
}) => {
  const [first] = await byAmount(page, person);
  await typeAmount(page, '4321');
  await person.api('DELETE', `/accounts/${first}`);
  await comeBack(page);
  await expect(page.locator('[data-slot="quick-action-footer"]')).toContainText(
    'Счёт удалён, записать остаток некуда. Сумма останется здесь, пока не закроете окно.',
  );
  await expect(amountField(page)).toHaveValue(/^4\s?321$/);
  await page.keyboard.press('Escape');
  await expect(card(page)).toContainText('Pocket 2');
  await focusStands(page);
});

test.describe('with the refusal made up by the test', () => {
  // WebKit does not show `page.route` what a page under a worker sends, so the
  // server would take the balance instead.
  test.use({ serviceWorkers: 'block' });

  test('a refused balance keeps the sheet, and a written one keeps the account and the focus', async ({
    page,
    person,
  }) => {
    const [first, second] = await byAmount(page, person);
    await atLeast(page, '500');
    const balances = new RegExp(`/accounts/${first}/balances$`);
    let refuse = () => {};
    const asked = new Promise<void>((done) => (refuse = done));
    await page.route(balances, async (route) => {
      if (route.request().method() !== 'POST') return route.fallback();
      await asked;
      await route.fulfill({
        status: 422,
        headers: { 'access-control-allow-origin': '*' },
        json: { code: 'validation_failed', message: '' },
      });
    });
    await typeAmount(page, '43');
    await save(page);
    // Written ahead of the answer, the amount is under the bound: the account leaves the list.
    await expect(row(page, first)).toHaveCount(0);
    refuse();
    await expect(row(page, first)).toHaveCount(1);
    await expect(amountField(page)).toHaveValue('43');
    await expect(card(page)).toContainText('Pocket 1');

    await page.unroute(balances);
    await save(page);
    await expect(page.getByRole('dialog')).toHaveCount(0);
    await expect(row(page, first)).toHaveCount(0);
    await expect(row(page, second)).toHaveCount(1);
    await expect(card(page)).toContainText('Pocket 1');
    await expect(card(page)).toContainText('43');
    await expect(page.getByTestId('account-record')).toBeFocused();
  });
});

test('amounts hidden in another tab give back the sheet and what was typed', async ({
  page,
  person,
  otherTab,
}) => {
  await byAmount(page, person);
  await atLeast(page, '700');
  await typeAmount(page, '4321');
  const other = await otherTab('/');
  const eye = other.getByTestId('home-hide-amounts');
  await eye.click();
  await expect(eye).toHaveAttribute('aria-pressed', 'true');
  await expect(amountField(page)).toHaveCount(0);
  await expect(page.getByTestId('balance-form')).toBeVisible();
  // A reveal belongs to its own tab, so it is asked for where the typing was.
  await page.locator('[data-slot="quick-action-amount"] [data-slot="hidden-field"]').click();
  await page.getByTestId('reveal-amounts').getByRole('button', { name: 'Показать' }).click();
  await expect(amountField(page)).toHaveValue(/^4\s?321$/);
  await expect(card(page)).toContainText('Pocket 1');
});

test('a first balance gives focus back, and the plus stays while an account is chosen', async ({
  page,
  person,
}) => {
  await page.setViewportSize(WIDE);
  await person.api('PATCH', '/me', { defaultCurrency: 'USD' });
  const made = await person.api('POST', '/accounts', {
    name: 'Never written',
    bank: 'Provider',
    country: 'PT',
    currency: 'USD',
    kind: 'cash',
  });
  const { id } = (await made.json()) as { id: string };
  await page.goto('/sign-in');
  await person.openSession(page);
  await page.goto('/accounts');
  await expect(page.getByTestId('fab')).toBeVisible();
  await expect(page.getByTestId('accounts-unwritten')).toBeVisible();
  await row(page, id).click();
  await expect(page).toHaveURL(new RegExp(`/accounts/${id}$`));
  await expect(page.getByTestId('fab')).toBeVisible();

  // The button of the empty journal goes with the first entry.
  await page.getByTestId('account-no-history').getByRole('button').click();
  await amountField(page).fill('12');
  await save(page);
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(page.getByTestId('account-no-history')).toHaveCount(0);
  await expect(page.getByTestId('account-record')).toBeFocused();
  await expect(page.getByTestId('accounts-unwritten')).toHaveCount(0);
});

test('a direct link brings the account into the view of a long list', async ({ page, person }) => {
  await byAmount(page, person, 9);
  const end = list(page).getByRole('link').last();
  await expect(end).not.toBeInViewport();
  const last = (await end.getAttribute('href'))!.split('/').pop()!;
  await page.goto(`/accounts/${last}`);
  await expect(card(page)).toBeVisible();
  await expect(row(page, last)).toBeInViewport({ ratio: 1 });
  expect(await page.evaluate(() => scrollY)).toBe(0);
});

test('a link to the archive shows what is in it, and moves nothing else', async ({
  page,
  person,
}) => {
  const [, , third] = (await threeAccounts(page, person)) as [string, string, string];
  await person.api('POST', `/accounts/${third}/archive`);
  for (const size of [WIDE, PHONE]) {
    /* Too low a window for the whole list. */
    await page.setViewportSize({ ...size, height: 420 });
    await page.goto('/accounts?archive=open');
    await expect(row(page, third)).toBeInViewport({ ratio: 1 });
    await expect(page.getByRole('button', { name: 'Скрыть архив' })).toBeInViewport({ ratio: 1 });
    if (size === WIDE) expect(await page.evaluate(() => scrollY)).toBe(0);
  }
});
