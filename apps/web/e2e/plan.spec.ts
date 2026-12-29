import type { Page } from '@playwright/test';
import { expect, test, type Person } from './fixtures/local';

/**
 * The Plan as the audit read it: two expenses are in sight on a phone without
 * scrolling (P-2), and there is one way to add on every filled segment (P-5).
 */
async function fill(person: Person) {
  const since = { currency: 'EUR', activeFrom: '2026-01-01' };
  await person.api('POST', '/income-sources', {
    ...since,
    name: 'Plan salary',
    grossAmount: '23000.00',
    payDays: [10],
  });
  const expenses = [
    ['Аренда квартиры', 'Жильё', 10900, 1],
    ['Электричество', 'Жильё', 80, 14],
    ['Интернет', 'Связь', 32, 8],
    ['Спортзал', 'Здоровье', 35, 2],
    ['Музыка', 'Подписки', 11, 18],
  ] as const;
  for (const [name, categoryName, amount, billingDay] of expenses)
    await person.api('POST', '/expenses', {
      ...since,
      name,
      categoryName,
      amount: `${amount}.00`,
      period: 'monthly',
      isEssential: true,
      billingDay,
    });
  await person.api('POST', '/budgets', { ...since, name: 'Plan food', monthlyLimit: '400.00' });
  await person.api('POST', '/goals', {
    name: 'Plan goal',
    targetAmount: '5000.00',
    currency: 'EUR',
  });
  await person.api('POST', '/assets', {
    name: 'Plan asset',
    currency: 'EUR',
    countsInTotal: true,
    acquiredOn: '2026-03-02',
    purchasePrice: '900.00',
  });
}

const rows = (page: Page) => page.locator('[data-testid^="expense-row-"]');
/** Every visible control that adds, whatever it is called; the pill's «+» records what happened. */
const adds = (page: Page) =>
  page
    .locator('header, main')
    .getByRole('button', { name: /^Добавить/ })
    .or(page.locator('header, main').getByRole('link', { name: /^Добавить/ }));

test('two charges are in sight on a phone, and no name is cut in large text', async ({
  page,
  person,
}) => {
  await fill(person);
  await page.setViewportSize({ width: 390, height: 664 });
  await page.goto('/');
  await person.openSession(page);
  await page.goto('/plan?tab=expenses');
  await expect(rows(page)).toHaveCount(5);
  const pill = await page.locator('nav').last().boundingBox();
  const second = await rows(page).nth(1).boundingBox();
  expect(second!.y + second!.height).toBeLessThanOrEqual(pill!.y);

  /* The shares are behind the filter, not beside it, and choosing one is the filter. */
  await expect(page.getByTestId('expenses-shares')).toHaveCount(0);
  await page.getByTestId('expenses-filter').focus();
  await page.keyboard.press('Enter');
  await page.getByRole('button', { name: /^Жильё/ }).focus();
  await page.keyboard.press('Space');
  await expect(rows(page)).toHaveCount(2);

  await page.addStyleTag({ content: 'html{font-size:200% !important}' });
  const cut = () =>
    page
      .locator('[data-slot="transaction-row-title"], [data-slot="transaction-row-category"]')
      .evaluateAll((all) => all.filter((one) => one.scrollWidth > one.clientWidth + 1).length);
  await expect.poll(cut).toBe(0);
  expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBe(0);
});

for (const [width, text] of [
  [320, '100%'],
  [320, '200%'],
  [1440, '200%'],
] as const)
  test(`no row or heading is cut and the open tab is whole at ${width}, text ${text}`, async ({
    page,
    person,
  }) => {
    await fill(person);
    const rent = { currency: 'EUR', activeFrom: '2026-01-01', name: 'Сдаю квартиру на набережной' };
    await person.api('POST', '/income-sources', { ...rent, grossAmount: '900.00', payDays: [5] });
    await person.api('POST', '/expenses', {
      ...rent,
      name: 'Страховка квартиры',
      categoryName: 'Жильё',
      amount: '540.00',
      period: 'yearly',
      isEssential: true,
      billingDay: 15,
      billingMonth: ((new Date().getMonth() + 5) % 12) + 1,
    });
    /* Its group has the longest heading of the ledger. */
    await person.api('POST', '/expenses', {
      ...rent,
      name: 'Курсы',
      categoryName: 'Учёба',
      amount: '50.00',
      period: 'monthly',
      isEssential: false,
      billingDay: 5,
      activeFrom: `${new Date().getFullYear() + 1}-02-01`,
    });
    await page.setViewportSize({ width, height: 844 });
    await page.addInitScript((size) => {
      document.addEventListener('DOMContentLoaded', () => {
        document.documentElement.style.fontSize = size;
      });
    }, text);
    await page.goto('/');
    await person.openSession(page);
    for (const [tab, rowsOf] of [
      ['income', 2],
      ['expenses', 7],
      ['budgets', 1],
    ] as const) {
      await page.goto(`/plan?tab=${tab}`);
      const lines = page.locator(
        '[data-slot="transaction-row-title"], [data-slot="transaction-row-category"], [data-slot="row-group-title"]',
      );
      await expect(page.locator('[data-slot="transaction-row"]')).toHaveCount(rowsOf);
      await page.evaluate(() => document.fonts.ready);
      expect(
        await lines.evaluateAll((all) =>
          all.filter((one) => one.scrollWidth > one.clientWidth + 1).map((one) => one.textContent),
        ),
        tab,
      ).toEqual([]);
      await expect(page.getByTestId(`tab-${tab}`), tab).toBeInViewport({ ratio: 0.99 });
      expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBe(0);
    }
  });

for (const width of [390, 1440])
  test(`one way to add on every filled segment at ${width}`, async ({ page, person }) => {
    await fill(person);
    await page.setViewportSize({ width, height: 844 });
    await page.goto('/');
    await person.openSession(page);
    const screens = {
      '/plan?tab=income': ['Доходы', 'Расходы', 'Бюджеты'],
      '/goals?tab=goals': ['Цели', 'Активы'],
    };
    const opened = {
      Доходы: '/plan/income/new',
      Расходы: '/plan/expenses/new',
      Бюджеты: '/plan/budgets/new',
      Цели: '/goals/new',
      Активы: '/assets/new',
    } as Record<string, string>;
    for (const [path, tabs] of Object.entries(screens)) {
      await page.goto(path);
      for (const tab of tabs) {
        await page.getByRole('tab', { name: tab }).click();
        await expect(
          page
            .getByRole('tabpanel')
            .getByText(/^Plan |^Аренда/)
            .first(),
        ).toBeVisible();
        await expect(adds(page), tab).toHaveCount(1);
        await adds(page).click();
        await expect(page, tab).toHaveURL(new RegExp(opened[tab]!));
        await page.goBack();
      }
    }
  });

test('an empty segment has one way in, and it is in the middle', async ({ page, person }) => {
  await page.goto('/');
  await person.openSession(page);
  for (const path of [
    '/plan?tab=income',
    '/plan?tab=expenses',
    '/plan?tab=budgets',
    '/goals?tab=goals',
    '/goals?tab=assets',
  ]) {
    await page.goto(path);
    const panel = page.getByRole('tabpanel');
    await expect(panel.locator('[data-testid$="-empty"]')).toBeVisible();
    await expect(page.locator('header').getByRole('button', { name: /^Добавить/ })).toHaveCount(0);
    await expect(
      panel.locator('a[href$="/new"], button').filter({ visible: true }),
      path,
    ).toHaveCount(1);
  }
});

test('separate income is recorded without an account and counted only beside annual income', async ({
  page,
  person,
}) => {
  const make = async (name: string, grossAmount: string) => {
    const source = (await (
      await person.api('POST', '/income-sources', { name, grossAmount, currency: 'EUR' })
    ).json()) as { id: string };
    await person.api('POST', '/inflows', { incomeSourceId: source.id, amount: grossAmount });
    return source.id;
  };
  await make('Работа', '610');
  const id = await make('Студия', '230');
  await page.goto('/');
  await person.openSession(page);
  await page.goto('/plan/income/' + id + '/edit');
  const toggle = page.getByTestId('source-separate').getByRole('switch');
  await expect(toggle).toHaveAttribute('aria-checked', 'false');
  await expect(page.getByTestId('source-account')).toBeVisible();
  await expect(page.getByTestId('source-primary')).toBeVisible();
  await toggle.click();
  await expect(page.getByTestId('source-account')).toHaveCount(0);
  await expect(page.getByTestId('source-primary')).toHaveCount(0);
  await page.getByTestId('form-submit').click();
  await expect(page.locator('[data-testid^="inflow-row-"]')).toContainText('Отдельно');
  // «Записать» has come to the place of «Сохранить»: a person taps it a moment later.
  await page.waitForTimeout(400);
  await page.getByTestId('source-record-inflow').click();
  await expect(page.getByTestId('inflow-source')).toContainText('Отдельно');
  await expect(page.getByTestId('inflow-account')).toHaveCount(0);
  await page.goto('/plan?tab=income');
  await expect(page.getByTestId('income-net')).toContainText('610');
  await expect(page.getByTestId('source-row-' + id)).toContainText('Отдельно');
  await page.goto('/goals?tab=results');
  await expect(page.getByTestId('year-income')).toContainText(
    /Мой доход.*610.*Студия.*230.*Вместе.*840/,
  );
  const sizes = await page
    .getByTestId('year-income')
    .locator('dd [data-amount]')
    .evaluateAll((amounts) => amounts.map((a) => parseFloat(getComputedStyle(a).fontSize)));
  expect(sizes).toHaveLength(3);
  expect(sizes[0]).toBeGreaterThan(Math.max(...sizes.slice(1)));
});

test.describe('a new form while the API is still being deployed', () => {
  test.use({ serviceWorkers: 'block' });

  test('an older server saves one ordinary source and the form warns about the missing flag', async ({
    page,
    person,
    environment,
  }) => {
    await person.createAccount('Everyday');
    await page.goto('/');
    await person.openSession(page);
    await page.route(environment.api + '/income-sources', async (route) => {
      if (route.request().method() !== 'POST') return route.continue();
      const input = route.request().postDataJSON();
      delete input.separate;
      const response = await route.fetch({ postData: input });
      const json = await response.json();
      delete json.separate;
      await route.fulfill({ response, json });
    });
    await page.goto('/plan/income/new');
    await page.getByTestId('source-name').locator('input').fill('Studio');
    await page.getByTestId('source-separate').getByRole('switch').click();
    await page.getByTestId('form-submit').click();
    await expect(page.getByText(/Сервер не подтвердил отдельный учёт/)).toBeVisible();
    await expect(page.getByTestId('source-record-inflow')).toBeVisible();
    const rows = await (await person.api('GET', '/income-sources')).json();
    expect(rows).toMatchObject([{ name: 'Studio', separate: false }]);
  });
});
