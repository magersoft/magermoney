import type { Page } from '@playwright/test';
import { expect, test } from './fixtures/local';
import { capital, monthBack, openWithMonths } from './support/sheet-months';

/**
 * Итоги as the audit walked them (C-5…C-8): the line on Home opens them by
 * their name, a month is opened from the chart in two presses, by hand and by
 * keyboard. Without a connection: `results-offline.spec.ts`.
 */
const title = (page: Page) => page.getByTestId('page-title');
const reading = (page: Page) => page.getByTestId('results-reading-month');

test('a month is found from Home, and Home is there on the way back', async ({
  page,
  person,
  browserName,
}) => {
  await openWithMonths(page, person, 2);
  const target = monthBack(4);

  await page.getByTestId('dash-results').click();
  await expect(title(page)).toHaveText('Итоги');
  await expect(title(page)).toBeInViewport();
  /* The link names the money by years, so that is what it opens, below the year and its months. */
  const years = page.getByTestId('capital-history');
  const heading = years.locator('h2');
  await expect(heading).toBeInViewport({ ratio: 1 });
  await expect(heading).toBeFocused();
  await expect(page).toHaveURL(/\/goals\?tab=results$/);
  await page.evaluate(() => scrollTo(0, 0));
  await expect(page.getByTestId('results-close')).toHaveText(`Закрыть ${monthBack(1).name}`);
  /* It is due once a month, so it is in the first screen of the smallest phone, clear of the pill. */
  const size = page.viewportSize()!;
  await page.setViewportSize({ width: 320, height: 568 });
  const [button, pill] = await Promise.all([
    page.getByTestId('results-close').boundingBox(),
    page.locator('nav').last().boundingBox(),
  ]);
  expect(button!.y + button!.height).toBeLessThanOrEqual(pill!.y);
  await page.setViewportSize(size);

  await page
    .getByTestId('results-bar')
    .filter({ hasText: capital(target.name) })
    .click();
  await expect(reading(page)).toHaveText(capital(target.name));
  await expect(page.getByTestId('results-reading-amount')).toContainText('1 000,00');
  await expect(page.getByTestId('results-reading-sheet')).toHaveText('из таблицы');
  await page.getByTestId('results-open-month').click();
  await expect(page).toHaveURL(new RegExp(`/results/${target.key}$`));

  await page.goBack();
  await expect(title(page)).toHaveText('Итоги');
  await expect(reading(page)).toHaveText(capital(target.name));
  // Safari gives no focus to a link that is clicked, so there is none to give back.
  const links = browserName !== 'webkit';
  if (links) await expect(page.getByTestId('results-open-month')).toBeFocused();
  await page.goBack();
  await expect(page.getByTestId('dash-results')).toBeVisible();
  if (links) await expect(page.getByTestId('dash-results')).toBeFocused();
});

test('a month just closed is there though the page went before it was kept', async ({
  page,
  person,
}) => {
  /* A save on its way is lost with the page. Here every one is, from the word given on. */
  await page.addInitScript(() => {
    const put = IDBObjectStore.prototype.put;
    IDBObjectStore.prototype.put = function (...args) {
      if ('keepsNothing' in window) throw new DOMException('The page is gone', 'AbortError');
      return put.apply(this, args);
    };
  });
  await openWithMonths(page, person, 2, ['USD', 'EUR']);
  const last = monthBack(1);
  await page.getByTestId('dash-results').click();
  await page.getByTestId('results-close').click();
  await page.getByTestId('close-next').click();
  await expect(page.getByTestId('close-submit')).toBeEnabled();
  await page.evaluate(() => Object.assign(window, { keepsNothing: true }));
  await page.getByTestId('close-submit').click();
  await expect(page).toHaveURL(new RegExp(`/results/${last.key}$`));
  await expect(page.getByTestId('month-saved')).toBeVisible();

  await page.goto(`/results/${last.key}`);
  await expect(page.getByTestId('month-saved')).toBeVisible();
  await page.getByTestId('display-currency').filter({ visible: true }).click();
  await expect(page.getByRole('menu')).toContainText('на день закрытия');
  await expect(page.getByRole('menu')).toContainText(
    'Для поступлений берём курс на день получения.',
  );
  await expect(page.getByRole('menu')).not.toContainText(/По курсу на|нет курса/i);
  await page.goto('/goals?tab=results');
  await expect(page.getByTestId('results-month-name').first()).toHaveText(capital(last.name));
  await expect(page.getByTestId('results-close')).toHaveCount(0);
  const currency = page.getByRole('button', { name: /Валюта показа/ });
  await currency.click();
  const menu = page.getByRole('menu');
  await expect(menu).toContainText('на день закрытия');
  await expect(menu).toContainText('сохранённые суммы');
  await expect(menu).not.toContainText(/По курсу на|нет курса/i);
  await page.keyboard.press('Escape');
  await expect(currency).toBeFocused();
  await page.getByRole('tab', { name: 'Цели' }).click();
  await currency.click();
  await expect(menu).toContainText('По курсу на');
  await expect(menu).not.toContainText('на день закрытия');
});

test('a link opens the month it names, with nothing left to close', async ({ page, person }) => {
  await openWithMonths(page, person, 1);
  await page.goto('/goals?tab=results');
  await expect(title(page)).toHaveText('Итоги');
  await expect(page.getByTestId('results-close')).toHaveCount(0);

  const before = monthBack(13);
  await page.goto(`/goals?tab=results&month=${before.key}`);
  await expect(reading(page)).toHaveText(capital(before.name));
  await expect(
    page.getByTestId('results-year-choice').filter({ hasText: before.key.slice(0, 4) }),
  ).toHaveAttribute('aria-pressed', 'true');
});

test('the keyboard reads the months one by one and opens one, without WebGL', async ({
  page,
  person,
}) => {
  await page.addInitScript(() => {
    Object.defineProperty(window, 'WebGL2RenderingContext', { value: undefined });
    HTMLCanvasElement.prototype.getContext = () => null;
  });
  await openWithMonths(page, person, 1);
  await page.goto(`/goals?tab=results&month=${monthBack(13).key}`);
  const bars = page.getByTestId('results-bar');
  const chosen = bars.locator('input:checked');
  await expect(chosen).toHaveCount(1);
  await chosen.focus();
  const first = await reading(page).textContent();
  /* The year before has the first month and those after it, whatever today is. */
  if ((await bars.locator('input:enabled').count()) > 1) {
    await page.keyboard.press('ArrowRight');
    await expect(reading(page)).not.toHaveText(first!);
  }
  await expect(bars.locator('input:checked')).toBeFocused();
  await expect(page.getByRole('radio', { checked: true })).toHaveAccessibleName(
    new RegExp(`^${await reading(page).textContent()}: `),
  );
  const next = page.getByTestId('results-open-month');
  const key = await next.getAttribute('href');
  await next.focus();
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(new RegExp(`${key}$`));
  await expect(page.getByTestId('month-year')).toBeAttached();
});

test('display currency under the title keeps the month and explains a missing total', async ({
  page,
  person,
}) => {
  await person.api('POST', '/me/currencies', { code: 'KPW' });
  await openWithMonths(page, person, 1, ['USD', 'KPW']);
  await page.goto('/goals?tab=results');
  await expect(page.getByTestId('results-segment')).toBeVisible();
  await page.getByRole('button', { name: /Валюта показа/ }).click();
  await expect(page.getByRole('menu')).toContainText('сохранённые суммы');
  await expect(page.getByRole('menu')).not.toContainText(/По курсу на|нет курса/i);
  const path = '/results/' + monthBack(2).key;
  await page.goto(path);
  const menu = page.getByRole('button', { name: /Валюта показа/ });
  await expect(page.getByTestId('month-now')).toContainText('4 900');
  await menu.click();
  await expect(page.getByRole('menu')).toContainText('сохранённые суммы');
  await expect(page.getByRole('menu')).not.toContainText(/По курсу на|нет курса/i);
  await page.getByRole('menuitemradio', { name: /KPW/ }).click();
  await expect(page.getByTestId('month-legacy-not-convertible')).toContainText('KPW');
  await expect(page.getByTestId('month-now')).toHaveCount(0);
  await menu.click();
  await page.getByRole('menuitemradio', { name: /USD/ }).click();
  await expect(page.getByTestId('month-now')).toContainText('4 900');
  expect(new URL(page.url()).pathname).toBe(path);
});
