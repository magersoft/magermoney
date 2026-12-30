import type { BrowserContext, Page } from '@playwright/test';
import type { AccountDto, SpendsPage } from '@magermoney/contracts';
import { Decimal } from '@magermoney/domain';
import { expect, test, type Person } from './fixtures/local';

import { DOUBLE_TAP_MS } from '../src/shared/layout/double-tap';
import { keyboardStands, textWithReducedMotion, withKeyboard } from './support/phone-keyboard';

test.use({ serviceWorkers: 'block', reducedMotion: 'reduce', hasTouch: true });
const form = (page: Page) => page.getByTestId('spend-form');
const save = (page: Page) => page.locator('[data-slot="quick-action-confirm"]');
const amount = (page: Page) => page.locator('[data-slot="quick-action-amount"] input');
const budget = (page: Page) => page.getByTestId('spend-budget').locator('select');
const account = (page: Page) => page.getByTestId('spend-account').locator('select');
const result = (page: Page) => page.getByTestId('spend-result');
const question = (page: Page) => page.getByTestId('spend-question');
const dateField = (page: Page) => page.getByTestId('spend-day').locator('input');
const undo = (page: Page) =>
  page.locator('[data-sonner-toast]').getByRole('button', { name: 'Отменить' });
const day = (date: Date) =>
  [
    date.getFullYear(),
    String(date.getMonth() + 1).padStart(2, '0'),
    String(date.getDate()).padStart(2, '0'),
  ].join('-');
const ago = (days: number) => {
  const at = new Date();
  at.setDate(at.getDate() - days);
  return at;
};
async function card(person: Person, name: string, currency = 'EUR', days = 1, marked = true) {
  const res = await person.api('POST', '/accounts', {
    name,
    bank: 'Test',
    country: 'PT',
    currency,
    kind: 'bank_account',
    isSpending: marked,
    openingBalance: { amount: '1412.90', recordedAt: ago(days).toISOString() },
  });
  return (await res.json()) as AccountDto;
}
async function setup(person: Person, days = 1, marked = true) {
  await person.api('PATCH', '/me', { defaultCurrency: 'EUR', reportingCurrencies: ['EUR', 'USD'] });
  const { id } = await card(person, 'На каждый день', 'EUR', days, marked);
  const add = async (name: string, currency = 'EUR') =>
    (await (
      await person.api('POST', '/budgets', {
        name,
        currency,
        monthlyLimit: '500',
        activeFrom: '2024-01-01',
      })
    ).json()) as { id: string };
  const food = await add('Продукты');
  await add('Рестораны');
  const account = async () =>
    ((await (await person.api('GET', '/accounts')).json()) as AccountDto[]).find(
      (a) => a.id === id,
    )!;
  return {
    id,
    food,
    account,
    add,
    list: async () => ((await (await person.api('GET', '/spends')).json()) as SpendsPage).items,
    write: async (value = '1300') =>
      person.api('POST', '/accounts/' + id + '/balances', { amount: value }),
    balance: async () => new Decimal((await account()).balance!).toFixed(2),
  };
}
async function enter(page: Page, person: Person) {
  await page.goto('/sign-in');
  await person.openSession(page);
  await page.goto('/');
  await expect(page.getByTestId('home-hide-amounts')).toBeVisible();
}
/** No network for the API alone, in either engine, over a reload too: WebKit does not take a page with a worker offline. */
const canLose = (context: BrowserContext, api: string) =>
  context.addInitScript((api) => {
    const lost = () => localStorage.getItem('lost') !== null;
    Object.defineProperty(Navigator.prototype, 'onLine', {
      configurable: true,
      get: () => !lost(),
    });
    const fetch = window.fetch.bind(window);
    window.fetch = (input, init) =>
      lost() && new Request(input).url.startsWith(api)
        ? Promise.reject(new TypeError('Load failed'))
        : fetch(input, init);
  }, api);
const lose = (page: Page) =>
  page.evaluate(() => {
    localStorage.setItem('lost', '1');
    dispatchEvent(new Event('offline'));
  });
const find = (page: Page) =>
  page.evaluate(() => {
    localStorage.removeItem('lost');
    dispatchEvent(new Event('online'));
  });

async function open(page: Page) {
  await page.getByTestId('quick-add').click();
  await page.getByTestId('segment-spend').click();
  await expect(form(page)).toBeVisible();
  await expect(save(page)).toBeEnabled();
  await page.waitForTimeout(DOUBLE_TAP_MS + 50);
}
async function record(page: Page) {
  await save(page).click();
  await expect(form(page)).toBeHidden();
}
for (const earlier of [false, true])
  test(
    'B1, B2, B6, F9: a purchase on the selected day, before statement ' + earlier,
    async ({ page, person }) => {
      const model = await setup(person);
      await person.api('POST', '/income-sources', {
        name: 'Работа',
        grossAmount: '2000',
        currency: 'EUR',
        payDays: [ago(-6).getDate()],
        isPrimary: true,
        activeFrom: '2024-01-01',
      });
      await enter(page, person);
      const daily = page.getByTestId('dash-daily');
      await expect(daily).toBeVisible();
      const before = (await daily.textContent())!;
      expect(before).toMatch(/\d/);
      await open(page);
      await expect(amount(page)).not.toBeFocused();
      await expect(account(page)).toHaveValue(model.id);
      await expect(dateField(page)).toHaveValue(day(new Date()));
      await expect(
        page.locator('[data-slot="spend-nav"] [data-slot="quick-action-confirm"]'),
      ).toHaveText('Записать');
      await amount(page).fill('18');
      await budget(page).selectOption(model.food.id);
      if (earlier) await dateField(page).fill(day(ago(2)));
      await expect(result(page)).toContainText(earlier ? /Счёт не изменится/ : /1.394,90/);
      await record(page);
      await expect(undo(page)).toBeVisible();
      expect(await model.balance()).toBe(earlier ? '1412.90' : '1394.90');
      expect((await model.list()).map((s) => [s.way, s.budgetId])).toEqual([
        [earlier ? 'counted' : 'debit', model.food.id],
      ]);
      if (earlier) {
        await expect(daily).toHaveText(before);
        return;
      }
      await expect(daily).not.toHaveText(before);
      await page.getByTestId('quick-add').click();
      await amount(page).fill('1364,90');
      await save(page).click();
      await expect(page.getByTestId('distribution').getByRole('heading')).toContainText('30,00');
    },
  );
for (const counted of [false, true])
  test(
    'B3 and B4: a same-day purchase requires an answer, counted ' + counted,
    async ({ page, person }) => {
      const model = await setup(person, 0);
      await enter(page, person);
      await open(page);
      await amount(page).fill('18');
      await expect(question(page)).toContainText(/1.412,90.*18,00.*1.394,90/);
      const choices = question(page).getByRole('radio');
      await expect(choices.first()).not.toBeChecked();
      await expect(choices.last()).not.toBeChecked();
      await save(page).click();
      await expect(question(page)).toContainText('Выберите ответ');
      expect(await model.list()).toEqual([]);
      await choices.last().check();
      await amount(page).fill('19');
      await expect(choices.last()).not.toBeChecked();
      await choices.first().check();
      await dateField(page).fill(day(ago(1)));
      await expect(question(page)).toHaveCount(0);
      await dateField(page).fill(day(new Date()));
      await expect(choices.first()).not.toBeChecked();
      await choices.nth(counted ? 0 : 1).check();
      await record(page);
      expect(await model.balance()).toBe(counted ? '1412.90' : '1393.90');
      expect((await model.list()).map((x) => x.budgetId)).toEqual([null]);
    },
  );
test('B7: a changed account asks for a fresh decision before writing', async ({ page, person }) => {
  const model = await setup(person);
  await enter(page, person);
  await open(page);
  await amount(page).fill('18');
  await expect(result(page)).toContainText(/1.394,90/);
  await model.write('1200');
  await save(page).click();
  await expect(page.getByTestId('spend-error')).toContainText('Остаток изменился');
  await expect(question(page)).toContainText(/1.200,00.*1.182,00/);
  expect(await model.list()).toEqual([]);
  await question(page).getByRole('radio').last().check();
  await record(page);
  expect(await model.balance()).toBe('1182.00');
});
test('a write freeze preserves both the input and the key', async ({ page, person }) => {
  const model = await setup(person);
  await enter(page, person);
  await open(page);
  const keys: (string | null)[] = [];
  await page.route('**/spends', async (route) => {
    if (route.request().method() !== 'POST') return route.continue();
    keys.push(await route.request().headerValue('idempotency-key'));
    if (keys.length > 1) return route.continue();
    return route.fulfill({ status: 503, json: { code: 'spends_read_only', message: 'Read only' } });
  });
  await amount(page).fill('18');
  await budget(page).selectOption(model.food.id);
  await save(page).click();
  await expect(page.getByTestId('spend-error')).toHaveText(
    'Запись трат временно отключена. Попробуйте позже.',
  );
  await expect(amount(page)).toHaveValue('18');
  await expect(budget(page)).toHaveValue(model.food.id);
  expect(await model.list()).toHaveLength(0);
  await record(page);
  expect(keys[0]).toBeTruthy();
  expect(keys).toEqual([keys[0], keys[0]]);
  expect(await model.list()).toHaveLength(1);
});
test('the second tap on Save cannot undo the purchase, even if released late', async ({
  page,
  person,
}) => {
  const model = await setup(person);
  await enter(page, person);
  await open(page);
  await amount(page).fill('18');
  await page.evaluate((ms) => {
    const observer = new MutationObserver(() => {
      const button = Array.from(
        document.querySelectorAll<HTMLButtonElement>('[data-sonner-toast] button'),
      ).find((el) => el.textContent?.includes('Отменить'));
      if (!button) return;
      observer.disconnect();
      button.dispatchEvent(
        new PointerEvent('pointerdown', { bubbles: true, clientX: 280, clientY: 45 }),
      );
      setTimeout(() => {
        button.click();
        document.documentElement.dataset.pressed = 'yes';
      }, ms + 50);
    });
    observer.observe(document.documentElement, { childList: true, subtree: true });
  }, DOUBLE_TAP_MS);
  await record(page);
  await expect(page.locator('html')).toHaveAttribute('data-pressed', 'yes');
  await page.waitForTimeout(DOUBLE_TAP_MS + 50);
  await expect(undo(page)).toBeVisible();
  expect(await model.list()).toHaveLength(1);
  await undo(page).tap();
  await expect.poll(async () => (await model.list()).length).toBe(0);
});
for (const newer of [false, true])
  test('undo a debit, after a new statement ' + newer, async ({ page, person }) => {
    const model = await setup(person);
    await enter(page, person);
    await open(page);
    await amount(page).fill('18');
    await record(page);
    await expect(undo(page)).toBeVisible();
    if (newer) await model.write();
    await page.waitForTimeout(DOUBLE_TAP_MS + 50);
    await undo(page).click();
    await expect(page.locator('[data-sonner-toast]').last()).toContainText(
      newer ? 'Счёт не изменился' : 'Деньги вернулись',
    );
    expect(await model.balance()).toBe(newer ? '1300.00' : '1412.90');
    expect(await model.list()).toHaveLength(0);
  });
test('the offline journal survives restart and asks again on the card over a later statement', async ({
  page,
  context,
  person,
  environment,
}) => {
  await canLose(context, environment.api);
  const model = await setup(person);
  await enter(page, person);
  await open(page);
  await expect(budget(page).locator('option')).toHaveCount(3);
  await page.keyboard.press('Escape');
  await expect(form(page)).toHaveCount(0);
  await lose(page);
  await page.getByTestId('quick-add').click();
  await amount(page).fill('1350');
  await save(page).click();
  await expect(page.getByTestId('balance-form')).toBeHidden();
  await page.waitForTimeout(DOUBLE_TAP_MS + 50);
  await open(page);
  await amount(page).fill('18');
  await budget(page).selectOption(model.food.id);
  await expect(question(page)).toContainText(/примерно.*1.332/);
  await question(page).getByRole('radio').last().check();
  await record(page);
  await expect(page.getByTestId('dash-capital')).toContainText(/примерно/i);
  await page.reload();
  await expect(page.getByTestId('dash-capital')).toContainText(/примерно/i);
  let seen: false | string = false;
  await page.route('**/spends', async (route) => {
    if (route.request().method() !== 'POST' || seen) return route.continue();
    seen = route.request().postDataJSON().seen.stated.id;
    await model.write('1200');
    await route.continue();
  });
  await find(page);
  await expect(page.getByTestId('unsaved-notice')).toBeVisible({ timeout: 20000 });
  expect(seen).toBeTruthy();
  expect(String(seen)).not.toContain('pending-');
  await page.getByTestId('unsaved-notice').click();
  const refused = page.getByTestId('refused-spend');
  await expect(refused).toContainText(/1.200,00.*1.182,00/);
  await refused.getByRole('radio').last().check();
  await refused.getByRole('button', { name: 'Записать' }).click();
  await expect(refused).toHaveCount(0);
  expect(await model.list()).toHaveLength(1);
  expect(await model.balance()).toBe('1182.00');
});
test('a same-day debit in another currency with no rate guesses no number', async ({
  page,
  person,
}) => {
  const model = await setup(person, 0);
  await person.api('POST', '/me/currencies', { code: 'GEL' });
  const trip = await model.add('Поездки', 'GEL');
  await page.route('**/spends', (r) =>
    r.request().method() === 'POST'
      ? r.fulfill({ status: 422, json: { code: 'RATE_MISSING', message: 'Missing rate' } })
      : r.continue(),
  );
  await page.route('**/rates?date=*', (r) =>
    r.fulfill({
      json: [{ base: 'EUR', quote: 'USD', value: '1.2', date: day(new Date()), source: 'manual' }],
    }),
  );
  await enter(page, person);
  await open(page);
  await budget(page).selectOption(trip.id);
  await amount(page).fill('18');
  await expect(question(page)).toContainText('Ещё нет, спишется со счёта');
  await question(page).getByRole('radio').last().check();
  await save(page).click();
  await expect(form(page)).toContainText('Нет курса для GEL');
  expect(await model.list()).toHaveLength(0);
});
test('a purchase first asks to show hidden amounts', async ({ page, person }) => {
  await setup(person);
  await enter(page, person);
  await page.getByTestId('home-hide-amounts').click();
  await open(page);
  await expect(form(page)).not.toContainText('412,90');
  await save(page).click();
  await expect(page.getByTestId('reveal-amounts')).toBeVisible();
});
for (const width of [320, 390])
  test('the action and the field above a phone keyboard at ' + width, async ({ page, person }) => {
    await page.setViewportSize({ width, height: width === 320 ? 568 : 844 });
    const keys = width === 320 ? 235 : 320;
    await withKeyboard(page, keys);
    await setup(person, 0);
    await enter(page, person);
    await open(page);
    for (const size of ['100%', '200%']) {
      await textWithReducedMotion(page, size);
      await amount(page).tap();
      await amount(page).fill('18');
      await keyboardStands(page, keys);
      await expect
        .poll(async () =>
          page.evaluate(() => {
            const inside = (selector: string) => {
              const rect = document.querySelector(selector)?.getBoundingClientRect();
              return rect && rect.top >= -1 && rect.bottom <= window.visualViewport!.height + 1;
            };
            return (
              inside('[data-slot=quick-action-amount] input') &&
              inside('[data-slot=quick-action-confirm]')
            );
          }),
        )
        .toBe(true);
      expect(await form(page).evaluate((n) => n.scrollWidth <= n.clientWidth + 1)).toBe(true);
      await amount(page).blur();
      await keyboardStands(page, 0);
    }
  });
