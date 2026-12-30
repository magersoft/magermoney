import { expect, test } from './fixtures/local';
import { client } from './support/demo-user';

test('income history spans the sheet and the journal before the first close', async ({
  page,
  person,
}) => {
  await person.api('POST', '/me/currencies', { code: 'KPW' });
  await person.api('PATCH', '/me', {
    defaultCurrency: 'USD',
    reportingCurrencies: ['USD', 'EUR', 'RUB', 'KPW'],
  });
  const admin = client('E2E_SUPABASE_SERVICE_ROLE_KEY');
  const months = Array.from({ length: 8 * 12 }, (_, i) => {
    const y = Math.floor(i / 12);
    const usd = BigInt(y + 1) ** 2n * 10n;
    return {
      user_id: person.id,
      month: 2003 + y + '-' + String((i % 12) + 1).padStart(2, '0') + '-01',
      usd: String(usd),
      eur: String((usd * 4n) / 5n),
      rub: String(usd * 80n),
      usd_rub: '80',
      eur_usd: '1.25',
    };
  });
  const result = await admin.from('legacy_income').insert(months);
  expect(result.error).toBeNull();
  const year = new Date().getUTCFullYear();
  for (const [name, amount, separate] of [
    ['Работа', '7250', false],
    ['Студия', '1520', true],
  ] as const) {
    const source = await (
      await person.api('POST', '/income-sources', {
        name,
        grossAmount: amount,
        currency: 'USD',
        separate,
      })
    ).json();
    await person.api('POST', '/inflows', {
      incomeSourceId: source.id,
      amount,
      receivedOn: year + '-01-01',
    });
  }
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto('/sign-in');
  await person.openSession(page);
  await page.goto('/goals?tab=results');
  await expect(page.getByTestId('income-link')).toContainText('Сколько поступило с 2003 года');
  await page.getByTestId('income-link').click();
  const menu = page.getByRole('button', { name: /Доход по годам.*Валюта показа/ });
  await expect(
    page.getByTestId('income-history').getByRole('group', { name: 'Валюта показа' }),
  ).toHaveCount(0);
  const show = async (code: string) => {
    await menu.click();
    const list = page.getByRole('menu');
    await expect(list).toContainText('сохранённые суммы');
    await expect(list).not.toContainText(/По курсу на|нет курса/i);
    await list.getByRole('menuitemradio', { name: new RegExp(code) }).click();
    await expect(menu).toContainText(code);
  };
  const chart = page.getByRole('slider', { name: 'Доход по годам' });
  const total = page.getByTestId('income-total');
  await expect(chart).toHaveAttribute('aria-valuenow', String(year));
  await expect(chart).toHaveAttribute('aria-valuetext', /год ещё идёт/);
  await expect(total).toContainText('8 770,00');
  const bars = await chart.locator('[aria-hidden=true] > div:first-child').evaluateAll((columns) =>
    columns.map((col) => {
      const bar = col.firstElementChild!;
      return {
        height: bar.getBoundingClientRect().height,
        base: col.getBoundingClientRect().bottom - bar.getBoundingClientRect().bottom,
        fill: getComputedStyle(bar).backgroundImage,
      };
    }),
  );
  expect(bars).toHaveLength(9);
  expect(bars.every((bar) => Math.abs(bar.base) <= 1)).toBe(true);
  for (const [i, bar] of bars.slice(0, 8).entries()) {
    // The sample grows with the square of the index. Even the shortest bar starts at zero.
    expect(Math.abs(bar.height - bars[7]!.height * ((i + 1) / 8) ** 2)).toBeLessThan(0.1);
  }
  expect(bars[7]!.fill).toBe('none');
  expect(bars[8]!.fill).toContain('repeating-linear-gradient');
  const jan = page.getByRole('button', { name: /Январь/ });
  await jan.click();
  await expect(jan).toHaveAttribute('aria-expanded', 'true');
  await expect(page.getByText(/1 января · Работа/)).toBeVisible();
  await show('EUR');
  await expect(chart).toHaveAttribute('aria-valuenow', String(year));
  await expect(jan).toHaveAttribute('aria-expanded', 'true');
  await expect(page.getByText(/1 января · Работа/)).toBeVisible();
  await show('USD');
  await chart.press('Home');
  await expect(chart).toHaveAttribute('aria-valuenow', '2003');
  await expect(total).toContainText('120,00');
  await chart.press('ArrowRight');
  await expect(total).toContainText('480,00');
  await expect(chart).toHaveAttribute('aria-valuetext', /300.*2003/);
  await page.getByLabel('Годы на шкале').selectOption({ label: '2007–2010' });
  await expect(chart).toHaveAttribute('aria-valuenow', '2010');
  await chart.click({ position: { x: 6, y: 20 } });
  await expect(chart).toHaveAttribute('aria-valuenow', '2007');
  await show('KPW');
  await expect(page.getByTestId('income-history')).toContainText(
    'Суммы из таблицы есть только в USD, EUR и RUB',
  );
  await expect(total).toHaveCount(0);
  await show('EUR');
  await expect(chart).toHaveAttribute('aria-valuenow', '2007');
  await expect(page.getByLabel('Годы на шкале')).toHaveValue('4');
  await expect(total).toContainText('2 400,00');
  await page.getByRole('button', { name: 'Скрыть суммы' }).click();
  await expect(chart).toHaveCount(0);
  await expect(total).not.toContainText('2 400');
  await expect(page.getByTestId('income-history')).not.toContainText('Средний курс');
  await page.getByRole('button', { name: 'Показать суммы' }).click();
  await expect(total).toContainText('2 400,00');
  await page.setViewportSize({ width: 320, height: 568 });
  await page.evaluate(() => (document.documentElement.style.fontSize = '200%'));
  await expect
    .poll(() => page.evaluate(() => document.documentElement.scrollWidth))
    .toBeLessThanOrEqual(320);
  const yearLabel = page.getByTestId('income-year').locator('..');
  expect(
    await yearLabel.evaluate((el) => {
      const range = document.createRange();
      range.selectNodeContents(el.firstChild!);
      return range.getClientRects().length;
    }),
  ).toBe(1);
  await page.goBack();
  await expect(page.getByTestId('results-segment')).toBeVisible();
  await page.evaluate(() => (document.documentElement.style.fontSize = '100%'));
  await page.goto('/');
  const flags = page.getByTestId('currency-switch');
  await expect(flags.locator('[aria-pressed=true]')).toContainText('EUR');
  await flags.getByRole('button', { name: /USD/ }).click();
  await expect(flags.locator('[aria-pressed=true]')).toContainText('USD');
  await page.goto('/results/income');
  await expect(menu).toContainText('USD');
  await expect(total).toContainText('8 770,00');
});

test.describe('waiting for the old months', () => {
  test.use({ serviceWorkers: 'block' });
  test('does not present an empty book before the last answer', async ({ page, person }) => {
    await page.goto('/sign-in');
    await person.openSession(page);
    let release!: () => void;
    const gate = new Promise<void>((resolve) => (release = resolve));
    await page.route('**/legacy-income', async (route) => {
      await gate;
      await route.continue();
    });
    const reading = page.waitForRequest('**/legacy-income');
    await page.goto('/results/income');
    await reading;
    await expect(page.getByTestId('income-loading')).toBeVisible();
    await expect(page.getByText('Поступлений пока нет')).toHaveCount(0);
    release();
    await expect(page.getByText('Поступлений пока нет')).toBeVisible();
  });
});

test('an offline receipt opens a new year without losing the previous year', async ({
  page,
  person,
  context,
}) => {
  await person.api('PATCH', '/me', { defaultCurrency: 'USD', reportingCurrencies: ['USD', 'EUR'] });
  const source = await (
    await person.api('POST', '/income-sources', {
      name: 'Studio',
      grossAmount: '60',
      currency: 'USD',
      separate: true,
    })
  ).json();
  const prior = new Date().getFullYear() - 1;
  await person.api('POST', '/inflows', {
    incomeSourceId: source.id,
    amount: '60',
    receivedOn: prior + '-01-03',
  });
  await page.goto('/sign-in');
  await person.openSession(page);
  await page.goto('/results/income');
  const total = page.getByTestId('income-total');
  await expect(total).toContainText('60,00');
  await page.getByTestId('display-currency').filter({ visible: true }).click();
  await expect(page.getByRole('menu')).toContainText('курс на день получения');
  await expect(page.getByRole('menu')).not.toContainText(/таблиц|По курсу на/i);
  await page.keyboard.press('Escape');
  await page.getByTestId('quick-add').click();
  await page.getByTestId('segment-inflow').click();
  await expect(page.getByTestId('inflow-source')).toContainText('Studio');
  await context.setOffline(true);
  try {
    await page.locator('[data-slot="quick-action-amount"] input').fill('87');
    await page.locator('[data-slot="quick-action-confirm"]').click();
    await expect(page.locator('[data-slot="quick-action-sheet"]')).toBeHidden();
    await expect(total).toContainText('87,00');
    await page.getByTestId('income-year').selectOption(String(prior));
    await expect(total).toContainText('60,00');
  } finally {
    await context.setOffline(false);
  }
});
