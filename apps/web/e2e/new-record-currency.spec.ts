import { expect, test } from './fixtures/local';

/**
 * A new record on a cold start by its own address: nothing is on the device
 * yet, and the currency list is here before the profile that names the main
 * currency (docs/design/direction.md, «Поля и запись под ними»).
 */
const FORMS = [
  { path: '/goals/new', name: 'goal-name', amount: 'goal-target', currency: 'goal-currency' },
  { path: '/assets/new', name: 'asset-name', amount: 'asset-price', currency: 'asset-currency' },
];

/* The held answer is held on the page, and a worker's requests do not pass through it. */
test.use({ serviceWorkers: 'block' });

for (const { path, name, amount, currency } of FORMS)
  test(`a cold ${path} never saves in a currency nobody chose`, async ({ page, person }) => {
    await person.api('PATCH', '/me', {
      defaultCurrency: 'EUR',
      reportingCurrencies: ['USD', 'EUR'],
    });
    let release = () => {};
    const held = new Promise<void>((resolve) => (release = resolve));
    await page.route('**/me', async (route) => {
      if (route.request().method() === 'GET') await held;
      await route.continue();
    });
    await page.goto('/sign-in');
    await person.openSession(page);
    await page.evaluate(() => localStorage.setItem('displayCurrency', 'USD'));

    const sent: string[] = [];
    page.on('request', (request) => {
      if (request.method() === 'POST' && /\/(goals|assets)$/.test(request.url()))
        sent.push((request.postDataJSON() as { currency: string }).currency);
    });

    await page.goto(path);
    await page.getByTestId(name).locator('input').fill('Copper kettle');
    await page.getByTestId(amount).locator('input').fill('250');
    const save = page.locator('main form button[type="submit"]');
    await save.click();
    await expect(page.getByTestId(currency)).toContainText('Выберите валюту');
    expect(sent).toEqual([]);

    release();
    await expect(page.getByTestId(currency).getByTestId('currency-value')).toHaveText('EUR');
    await expect(page.getByTestId(amount).locator('input')).toHaveValue('250');
    await save.click();
    await expect.poll(() => sent).toEqual(['EUR']);
    await expect(page).not.toHaveURL(new RegExp(`${path}$`));
  });

for (const locale of ['ru', 'en'] as const) {
  test(`the empty currency field fits a 320px phone in ${locale}`, async ({ page, person }) => {
    await person.api('PATCH', '/me', { locale });
    await page.setViewportSize({ width: 320, height: 568 });
    await page.goto('/sign-in');
    await person.openSession(page);
    await page.route('**/me/currencies', (route) => route.fulfill({ json: [] }));
    await page.goto('/accounts/new');
    await expect(page.locator('html')).toHaveAttribute('lang', locale);
    const value = page.getByTestId('form-currency').getByTestId('currency-value');
    await expect(value).toHaveText(locale === 'ru' ? /Выб/ : /Pick|Select/);
    await page.evaluate(() => document.fonts.ready);
    expect(
      await value.evaluate((el) => el.clientWidth > 0 && el.scrollWidth <= el.clientWidth),
    ).toBe(true);
  });
}
