import { closedAt } from './support/spends';
import type { BrowserContext, Page } from '@playwright/test';
import type { AccountDto, SpendsPage } from '@magermoney/contracts';
import { Decimal } from '@magermoney/domain';
import { expect, test, type Person } from './fixtures/local';

import { storageState } from './support/demo-user';
import { queue } from './support/stored-queue';
import { silentServer, throughServer } from './support/silent-server';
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
      await expect(account(page)).toHaveCount(0);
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
  await page.setViewportSize({ width: 320, height: 568 });
  const model = await setup(person);
  await enter(page, person);
  await open(page);
  await amount(page).fill('18');
  await expect(result(page)).toContainText(/1.394,90/);
  await model.write('1200');
  await save(page).click();
  await expect(page.getByTestId('spend-error')).toContainText('Остаток изменился');
  await expect(question(page)).toContainText(/1.200,00.*1.182,00/);
  await expect(question(page)).toBeInViewport({ ratio: 1 });
  expect(await model.list()).toEqual([]);
  await question(page).getByRole('radio').last().check();
  await page.waitForTimeout(DOUBLE_TAP_MS + 50);
  await record(page);
  expect(await model.balance()).toBe('1182.00');
});
test('a second purchase waits for the account read of the first', async ({ page, person }) => {
  const model = await setup(person, 3);
  await enter(page, person);
  await open(page);
  await amount(page).fill('18');
  let posts = 0;
  page.on('request', (r) => {
    if (r.url().endsWith('/spends') && r.method() === 'POST') posts++;
  });
  const hold = Promise.withResolvers<void>();
  let waiting = false;
  await page.route('**/accounts', async (route) => {
    if (posts !== 1 || route.request().method() !== 'GET') return route.continue();
    waiting = true;
    await hold.promise;
    await route.continue();
  });
  try {
    await save(page).click();
    await expect.poll(() => waiting).toBe(true);
    await page.locator('[data-slot=spend-nav] [data-slot=quick-action-close]').click();
    await expect(form(page)).toBeHidden();
    await page.getByTestId('quick-add').click();
    await page.getByTestId('segment-spend').click();
    await expect(form(page)).toBeVisible();
    await amount(page).fill('7');
    await expect(save(page)).toBeDisabled();
    await expect(save(page)).toHaveAccessibleDescription('Обновляем остаток после прошлой траты');
    await expect(form(page).getByText('Обновляем остаток после прошлой траты')).toBeInViewport();
    expect(posts).toBe(1);
  } finally {
    hold.resolve();
  }
  await expect(save(page)).toBeEnabled();
  await expect(save(page)).toHaveAccessibleDescription('');
  await page.waitForTimeout(DOUBLE_TAP_MS + 50);
  await record(page);
  expect(posts).toBe(2);
  expect(await model.list()).toHaveLength(2);
  expect(await model.balance()).toBe('1387.90');
});

// Keep both real taps in one gesture even when the runner takes longer than
// DOUBLE_TAP_MS to check the intervening screen. The guards use both clocks:
// when the pointer went down and when the page handled it. Timers keep running.
async function doubleTap(page: Page, gesture: () => Promise<void>) {
  const resume = await page.evaluateHandle(() => {
    const at = performance.now();
    const stamp = Object.getOwnPropertyDescriptor(Event.prototype, 'timeStamp')!;
    performance.now = () => at;
    Object.defineProperty(Event.prototype, 'timeStamp', { get: () => at });
    return () => {
      Reflect.deleteProperty(performance, 'now');
      Object.defineProperty(Event.prototype, 'timeStamp', stamp);
    };
  });
  try {
    await gesture();
  } finally {
    await resume.evaluate((restore) => restore());
    await resume.dispose();
  }
}

test('a second tap cannot accept the new balance after a 409', async ({ page, person }) => {
  const model = await setup(person, 3);
  await enter(page, person);
  await open(page);
  await amount(page).fill('18');
  await expect(result(page)).toContainText(/1.394,90/);
  const updated = await person.api('POST', '/accounts/' + model.id + '/balances', {
    amount: '1000',
    recordedAt: ago(1).toISOString(),
  });
  expect(updated.ok).toBe(true);
  let posts = 0;
  page.on('request', (r) => {
    if (r.url().endsWith('/spends') && r.method() === 'POST') posts++;
  });
  await doubleTap(page, async () => {
    await save(page).tap();
    await expect(page.getByTestId('spend-error')).toContainText('Остаток изменился');
    await expect(result(page)).toContainText('982,00');
    await save(page).tap();
  });
  await page.waitForTimeout(DOUBLE_TAP_MS + 50);
  expect(posts).toBe(1);
  expect(await model.list()).toHaveLength(0);
  await record(page);
  expect(await model.balance()).toBe('982.00');
});

test('a lost purchase reply does not promise a second debit', async ({ page, person }) => {
  const model = await setup(person);
  await enter(page, person);
  await open(page);
  const keys: (string | null)[] = [];
  let cut = true;
  await page.route('**/spends', async (r) => {
    if (r.request().method() !== 'POST') return r.continue();
    keys.push(await r.request().headerValue('idempotency-key'));
    if (!cut) return r.continue();
    await r.fetch();
    return r.abort();
  });
  await amount(page).fill('18');
  await save(page).click();
  await expect(page.getByTestId('spend-error')).toContainText('Ответа нет', { timeout: 20000 });
  expect(await model.balance()).toBe('1394.90');
  await expect(result(page)).toHaveCount(0);
  cut = false;
  await record(page);
  expect(keys.length).toBeGreaterThan(1);
  expect(keys[0]).toBeTruthy();
  expect(new Set(keys).size).toBe(1);
  expect(await model.list()).toHaveLength(1);
  expect(await model.balance()).toBe('1394.90');
});

test('a cleared purchase date makes no claim about the budget or balance', async ({
  page,
  person,
}) => {
  const model = await setup(person);
  await enter(page, person);
  await open(page);
  await amount(page).fill('18');
  await budget(page).selectOption(model.food.id);
  await expect(result(page)).toContainText(/1.394,90/);
  await dateField(page).fill('');
  await expect(form(page)).not.toContainText('начинается');
  await expect(result(page)).toHaveCount(0);
  await save(page).click();
  expect(await model.list()).toHaveLength(0);
  await dateField(page).fill(day(new Date()));
  await expect(result(page)).toContainText(/1.394,90/);
});

for (const [width, height] of [
  [375, 667],
  [360, 640],
  [320, 568],
] as const)
  test(
    'a missing answer reveals the entire purchase question at ' + width,
    async ({ page, person }) => {
      await page.setViewportSize({ width, height });
      const model = await setup(person, 0);
      await card(person, 'Другой', 'EUR', 1, false);
      await enter(page, person);
      await open(page);
      await expect(account(page)).toHaveValue(model.id);
      await amount(page).fill('18');
      await amount(page).blur();
      await save(page).tap();
      await expect(question(page).getByRole('alert')).toHaveText('Выберите ответ');
      await expect(question(page)).toBeInViewport({ ratio: 1, timeout: 1500 });
      expect(await model.list()).toHaveLength(0);
    },
  );

test('a second tap on the purchase close button cannot open the profile', async ({
  page,
  person,
}) => {
  await page.setViewportSize({ width: 320, height: 568 });
  await setup(person);
  await enter(page, person);
  await open(page);
  const close = page.locator('[data-slot=spend-nav] [data-slot=quick-action-close]');
  const b = (await close.boundingBox())!;
  const tap = () => page.touchscreen.tap(b.x + b.width / 2, b.y + b.height / 2);
  await doubleTap(page, async () => {
    await tap();
    await expect(form(page)).toBeHidden();
    await tap();
  });
  await page.waitForTimeout(DOUBLE_TAP_MS + 50);
  expect(new URL(page.url()).pathname).toBe('/');
  await page.getByTestId('home-avatar').tap();
  await expect(page).toHaveURL(/\/settings$/);
});

for (const size of ['100%', '200%'])
  test(
    'the spend header keeps its action and fits the wait at 320px and ' + size,
    async ({ page, person }) => {
      await page.setViewportSize({ width: 320, height: 640 });
      await setup(person);
      await enter(page, person);
      await open(page);
      await amount(page).fill('18');
      await textWithReducedMotion(page, size);
      await page.evaluate(() => document.fonts.ready.then(() => undefined));
      const button = save(page);
      const before = (await button.boundingBox())!;
      if (size === '100%') expect(before.x).toBeGreaterThan(160);
      const header = page.locator('[data-slot=spend-nav]');
      const close = header.locator('[data-slot=quick-action-close]');
      const cross = (await close.boundingBox())!;
      let release!: () => void;
      const hold = new Promise<void>((resolve) => {
        release = resolve;
      });
      await page.route('**/spends', async (route) => {
        if (route.request().method() === 'POST') await hold;
        await route.continue();
      });
      try {
        await button.press('Enter');
        const label = button.locator('[data-slot=button-pending]');
        await expect(label).toHaveText('Записываем…');
        await expect(label.locator('[data-slot=pending-ring]')).toBeVisible();
        await expect(button).toBeFocused();
        await expect(label).toHaveCSS('outline-style', 'solid');
        await expect(label).toHaveCSS('outline-width', '2px');
        await expect(button).toHaveCSS('outline-style', 'none');
        expect(await button.boundingBox()).toEqual(before);
        expect(await close.boundingBox()).toEqual(cross);
        const bounds = await label.evaluate((el) => {
          const words = document.createRange();
          words.selectNodeContents(el);
          const { left, right, top, bottom } = words.getBoundingClientRect();
          return { left, right, top, bottom };
        });
        expect(bounds.left).toBeGreaterThanOrEqual(cross.x + cross.width);
        expect(bounds.right).toBeLessThanOrEqual(320);
        expect(bounds.top).toBeGreaterThanOrEqual(before.y);
        expect(bounds.bottom).toBeLessThanOrEqual(before.y + before.height);
      } finally {
        release();
      }
      await expect(form(page)).toBeHidden();
    },
  );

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
    'Сейчас траты можно только смотреть. Попробуйте позже.',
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
for (const [currency, before, delta] of [
  ['RUB', '30000', '15000'],
  ['JPY', '1500000', '1234320'],
  ['BTC', '1', '0,12345678'],
] as const)
  test('a purchase keeps every digit when entered in ' + currency, async ({ page, person }) => {
    await page.setViewportSize({ width: 320, height: 640 });
    await withKeyboard(page, 240);
    await person.api('PATCH', '/me', {
      defaultCurrency: 'EUR',
      reportingCurrencies: ['EUR', 'USD'],
    });
    const codes = await (await person.api('GET', '/me/currencies')).text();
    if (!codes.includes('"' + currency + '"'))
      await person.api('POST', '/me/currencies', { code: currency });
    await person.api('POST', '/accounts', {
      name: 'Кошелёк',
      bank: 'Test',
      country: 'PT',
      currency,
      kind: 'bank_account',
      isSpending: true,
      openingBalance: { amount: before, recordedAt: ago(1).toISOString() },
    });
    await person.api('POST', '/budgets', {
      name: 'Продукты',
      currency: 'EUR',
      monthlyLimit: '20000',
      activeFrom: '2024-01-01',
    });
    await page.route('**/rates?date=*', (r) =>
      r.fulfill({
        json: ['EUR', currency].map((base) => ({
          base,
          quote: 'USD',
          date: day(new Date()),
          value: '1.2',
          source: 'manual',
        })),
      }),
    );
    await enter(page, person);
    await open(page);
    const input = amount(page);
    await input.fill(delta);
    await input.blur();
    await expect.poll(async () => (await input.inputValue()).replace(/\s/g, '')).toBe(delta);
    await expect(page.getByTestId('spend-currency')).toContainText(currency);
    for (const width of [320, 344, 390]) {
      await page.setViewportSize({ width, height: width === 390 ? 844 : 640 });
      for (const size of ['100%', '200%']) {
        await textWithReducedMotion(page, size);
        for (const theme of ['light', 'dark']) {
          await page.evaluate((theme) => {
            document.documentElement.dataset.theme = theme;
          }, theme);
          await page.evaluate(() => document.fonts.ready);
          await input.scrollIntoViewIfNeeded();
          await expect
            .poll(() => input.evaluate((i) => i.scrollWidth - i.clientWidth), { timeout: 1200 })
            .toBeLessThanOrEqual(1);
          expect(await form(page).evaluate((s) => s.scrollWidth <= s.clientWidth + 1)).toBe(true);
        }
        if (size === '100%') {
          await input.tap();
          await keyboardStands(page, 240);
          await expect
            .poll(() =>
              input.evaluate(
                (el) => el.getBoundingClientRect().bottom <= window.visualViewport!.height,
              ),
            )
            .toBe(true);
          await input.blur();
          await keyboardStands(page, 0);
        }
      }
    }
  });
test('an offline currency without a quote is kept unpriced across a restart', async ({
  page,
  context,
  environment,
  person,
}) => {
  await canLose(context, environment.api);
  const model = await setup(person);
  await person.api('POST', '/me/currencies', { code: 'GEL' });
  const trip = await model.add('Поездки', 'GEL');
  await page.route('**/rates?date=*', (r) =>
    r.fulfill({
      json: [{ base: 'EUR', quote: 'USD', date: day(new Date()), value: '1.2', source: 'manual' }],
    }),
  );
  await enter(page, person);
  await open(page);
  await budget(page).selectOption(trip.id);
  await amount(page).fill('18');
  await expect(result(page)).toContainText('станет известно после записи');
  await lose(page);
  await record(page);
  const total = page.getByTestId('dash-capital');
  await expect(total).toContainText('Сумма уточнится');
  await expect(page.getByTestId('capital-total')).toHaveCount(0);
  await page.reload();
  await expect(total).toContainText('Сумма уточнится');
  await expect(page.getByTestId('capital-total')).toHaveCount(0);
  expect(await model.list()).toHaveLength(0);
  // Supply the rate locally on the server for the queued day before reconnecting.
  await person.api('PUT', '/rates/manual', { base: 'GEL', value: '0.3', date: day(new Date()) });
  await find(page);
  await expect.poll(async () => (await model.list()).length, { timeout: 15000 }).toBe(1);
  await expect(page.getByTestId('capital-total')).toBeVisible();
  const item = (await model.list())[0]!;
  expect(item.currency).toBe('GEL');
  expect(new Decimal(item.amount).eq('18')).toBe(true);
  expect(new Decimal(item.accountAmount).gt('0')).toBe(true);
  expect(await model.balance()).toBe(new Decimal('1412.90').minus(item.accountAmount).toFixed(2));
});

// Free the device on the actual click. If it recovers while Playwright
// is still moving to the button, the automatic retry can close the dialog.
async function retryOnRecovery(page: Page) {
  const button = page.getByRole('alertdialog').getByRole('button', { name: 'Повторить' });
  await button.evaluate((el) => {
    el.addEventListener('click', () => document.dispatchEvent(new Event('free-device')), {
      capture: true,
      once: true,
    });
  });
  await button.click();
}

test('a second offline sheet can retry both uncommitted writes', async ({
  page,
  context,
  environment,
  person,
}) => {
  await canLose(context, environment.api);
  const model = await setup(person);
  await person.api('POST', '/income-sources', {
    name: 'Studio',
    grossAmount: '2000',
    currency: 'EUR',
    isPrimary: true,
    activeFrom: '2024-01-01',
  });
  await enter(page, person);
  await open(page);
  await budget(page).selectOption(model.food.id);
  await amount(page).fill('18');
  await lose(page);
  await page.evaluate(() => {
    const put = IDBObjectStore.prototype.put;
    IDBObjectStore.prototype.put = function (value, key) {
      if (key === 'REACT_QUERY_OFFLINE_CACHE') throw new DOMException('Full', 'QuotaExceededError');
      return put.call(this, value, key);
    };
    document.addEventListener('free-device', () => (IDBObjectStore.prototype.put = put));
  });
  await save(page).click();
  const dialog = page.getByRole('alertdialog');
  await dialog.getByRole('button', { name: 'Назад' }).click();
  await expect(dialog).toBeHidden();
  await page.keyboard.press('Escape');
  await expect(form(page)).toBeHidden();
  await page.getByTestId('quick-add').click();
  await page.getByTestId('segment-inflow').click();
  await page.getByTestId('inflow-account').locator('select').selectOption(model.id);
  await amount(page).fill('20');
  await save(page).click();
  await expect(dialog).toContainText('Изменение пока только в приложении');
  await retryOnRecovery(page);
  await expect(dialog).toBeHidden();
  await expect(save(page)).toBeHidden();
  expect((await queue(page))?.count).toBe(2);
  await find(page);
  await expect.poll(model.balance).toBe('1414.90');
  expect(await model.list()).toHaveLength(1);
});

for (const mode of ['full', 'late', 'reconnect', 'online before commit', 'recovering'] as const)
  test(
    'an offline purchase stays in memory while the device is ' + mode,
    async ({ page, context, environment, person, otherTab }) => {
      await canLose(context, environment.api);
      const model = await setup(person);
      await enter(page, person);
      const peer = mode === 'recovering' ? await otherTab('/') : null;
      if (peer) await expect(peer.getByTestId('home-hide-amounts')).toBeVisible();
      let posts = 0;
      context.on('request', (r) => {
        if (r.url().endsWith('/spends') && r.method() === 'POST') posts++;
      });
      const row = page.getByTestId('budget-row-' + model.food.id);
      if (mode === 'full') {
        await page.goto('/plan?tab=budgets');
        await expect(row).toBeVisible();
      }
      await open(page);
      await budget(page).selectOption(model.food.id);
      await amount(page).fill('18');
      await lose(page);
      if (peer) await lose(peer);
      await page.evaluate((mode) => {
        let blocked = true;
        document.addEventListener('free-device', () => (blocked = false));
        const put = IDBObjectStore.prototype.put;
        IDBObjectStore.prototype.put = function (value, key) {
          if (blocked && key === 'REACT_QUERY_OFFLINE_CACHE') {
            if (mode === 'full' || mode === 'reconnect' || mode === 'recovering')
              throw new DOMException('Full', 'QuotaExceededError');
            // Keep the transaction alive after the put, before commit.
            const hold = () => {
              if (blocked) this.get('wait').onsuccess = hold;
            };
            hold();
          }
          return put.call(this, value, key);
        };
      }, mode);
      await save(page).click();
      const warning = page.getByText('Изменение пока только в приложении', { exact: true });
      await expect(warning).toBeVisible();
      await expect(page.getByText(/Сохранено на устройстве/)).toHaveCount(0);
      await expect(amount(page)).toHaveValue('18');
      if (mode === 'full') await expect(row).toContainText('Ждёт отправки');
      expect(await model.list()).toHaveLength(0);
      if (mode === 'reconnect' || mode === 'online before commit') {
        await find(page);
        if (mode === 'online before commit')
          await page.evaluate(() => document.dispatchEvent(new Event('free-device')));
      } else {
        if (mode === 'late') {
          await page.getByRole('button', { name: 'Повторить' }).click();
          await expect(
            page.getByRole('alertdialog').locator('button[aria-busy="true"]'),
          ).toContainText('Повторяем…');
          await expect(warning).toBeVisible();
        }
        if (mode === 'full') await retryOnRecovery(page);
        else await page.evaluate(() => document.dispatchEvent(new Event('free-device')));
        await expect(page.getByText(/Сохранено на устройстве/).first()).toBeVisible();
        expect((await queue(page))?.count).toBe(1);
        if (mode === 'full') await expect(row).toContainText('Ждёт отправки');
        await find(page);
        if (peer) await find(peer);
      }
      await expect(warning).toHaveCount(0);
      await expect(form(page)).toBeHidden();
      await expect.poll(async () => (await model.list()).length).toBe(1);
      expect(await model.balance()).toBe('1394.90');
      if (peer) await expect.poll(async () => (await queue(peer))?.count).toBe(0);
      expect(posts).toBe(1);
    },
  );

test('a refused purchase can be retried after the old scripts disappear', async ({
  page,
  context,
  environment,
  person,
}) => {
  const model = await setup(person);
  await canLose(context, environment.api);
  await enter(page, person);
  await open(page);
  await budget(page).selectOption(model.food.id);
  await amount(page).fill('18');
  await lose(page);
  await record(page);
  // A lost request leaves the same network card as an old missing module.
  await page.route('**/spends', (route) => route.abort());
  await find(page);
  const notice = page.getByTestId('unsaved-notice');
  await expect(notice).toBeVisible({ timeout: 20000 });
  expect(await model.list()).toHaveLength(0);
  await page.unroute('**/spends');
  // Drop the module map. Retry must work in an already open list too.
  await page.reload();
  await notice.click();
  const retry = page
    .getByTestId('unsaved-sheet')
    .getByRole('button', { name: 'Повторить', exact: true });
  await expect(retry).toBeVisible();
  await page.route('**/assets/*.js*', (route) => route.fulfill({ status: 404 }));
  let posts = 0;
  page.on('request', (request) => {
    if (request.method() === 'POST' && request.url().endsWith('/spends')) posts++;
  });
  await retry.click();
  await expect.poll(async () => (await model.list()).length).toBe(1);
  await expect(notice).toHaveCount(0);
  expect(posts).toBe(1);
  expect(await model.balance()).toBe('1394.90');
});

test.describe('installed app', () => {
  test.use({ serviceWorkers: 'allow' });

  async function openWindows(
    page: Page,
    person: Person,
    api: string,
    origin: string,
    path: string,
  ) {
    const context = page.context();
    await throughServer(context, api);
    await canLose(context, api);
    // Keep both windows visible so the updated one cannot take over a
    // write while the first is still using its original code.
    await context.addInitScript(() => {
      Object.defineProperty(document, 'visibilityState', { get: () => 'visible' });
      Object.defineProperty(document, 'hidden', { get: () => false });
    });
    await page.addInitScript(
      ({ name, value }) => localStorage.setItem(name, value),
      storageState(await person.session()).origins[0]!.localStorage[0]!,
    );
    await page.goto(origin + path);
    await expect
      .poll(() => page.evaluate(() => !!navigator.serviceWorker.controller), { timeout: 20000 })
      .toBe(true);
    const other = await context.newPage();
    await other.goto(origin + '/');
    await expect(other.getByTestId('capital-total')).toBeVisible();
    return other;
  }

  test('two parked edits survive the other window replacing every script', async ({
    page,
    context,
    environment,
    person,
  }) => {
    test.setTimeout(60000);
    const model = await setup(person);
    await model.write('1400');
    const server = await silentServer(environment.api, () => undefined);
    try {
      const other = await openWindows(
        page,
        person,
        environment.api,
        server.origin,
        '/accounts/' + model.id,
      );
      const entry = page.locator('button[data-testid^="balance-entry-"]').first();
      await expect(entry).toBeVisible();
      const rules = await page.evaluate(async () => {
        const name = (await caches.keys()).find((k) => k.includes('precache'))!;
        const assets = await (await caches.open(name)).keys();
        return assets.find((k) => k.url.includes('/assets/edit-conflict-'))!.url;
      });
      await lose(page);
      await lose(other);
      for (const [i, value] of ['1390', '1385'].entries()) {
        await entry.click();
        await amount(page).fill(value);
        await page.waitForTimeout(DOUBLE_TAP_MS + 50);
        await save(page).click();
        await expect(page.getByTestId('balance-form')).toBeHidden();
        await expect.poll(async () => (await queue(page))?.count).toBe(i + 1);
      }
      async function update(directory: string) {
        server.replaceScripts();
        expect((await context.request.get(rules)).status()).toBe(404);
        await other.evaluate(async () => {
          await (await navigator.serviceWorker.getRegistration())!.update();
        });
        await other
          .getByRole('button', { name: 'Обновить', exact: true })
          .click({ timeout: 20000 });
        await other
          .getByRole('alertdialog')
          .getByRole('button', { name: 'Обновить', exact: true })
          .click();
        await expect(other.locator('script[type=module][src]').first()).toHaveAttribute(
          'src',
          new RegExp('^/' + directory + '/'),
          { timeout: 20000 },
        );
        await expect(other.getByTestId('capital-total')).toBeVisible();
      }
      await update('next');
      await update('next2');
      const requests: number[] = [];
      page.on('response', (response) => {
        if (response.url() === rules) requests.push(response.status());
      });
      await find(page);
      await find(other);
      await expect.poll(async () => (await queue(page))?.count).toBe(0);
      expect(await model.balance()).toBe('1385.00');
      await expect(page.getByTestId('unsaved-notice')).toHaveCount(0);
      expect(requests).toEqual([200]);
      // Only the two preceding releases are supported. The third update
      // must drop this module even though no new copy has the same URL.
      await update('next3');
      await expect
        .poll(() => page.evaluate(async (url) => !!(await caches.match(url)), rules))
        .toBe(false);
    } finally {
      server.close();
    }
  });

  test('a sibling window sees a drained purchase without another write', async ({
    page,
    environment,
    person,
  }) => {
    const model = await setup(person);
    const server = await silentServer(environment.api, () => undefined);
    try {
      const other = await openWindows(page, person, environment.api, server.origin, '/');
      const total = other.getByTestId('capital-total');
      await expect(total).toContainText('1 412,90');
      await open(page);
      await budget(page).selectOption(model.food.id);
      await amount(page).fill('18');
      await lose(page);
      await lose(other);
      await record(page);
      expect((await queue(page))?.count).toBe(1);

      // The reader reconnects first. No optimistic patch in this window.
      await find(other);
      await expect(total).toContainText('1 412,90');
      await find(page);
      await expect.poll(async () => (await queue(page))?.count).toBe(0);
      await expect(page.getByTestId('capital-total')).toContainText('1 394,90');
      await other.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
      await expect(total).toContainText('1 394,90');
      expect(server.asked('/__api/spends')).toBe(1);
    } finally {
      server.close();
    }
  });

  test('a parked purchase survives the other window replacing every script', async ({
    page,
    context,
    environment,
    person,
  }) => {
    test.setTimeout(60000);
    const model = await setup(person);
    const server = await silentServer(environment.api, () => undefined);
    try {
      const other = await openWindows(page, person, environment.api, server.origin, '/');
      await expect(page.getByTestId('capital-total')).toBeVisible();
      const entry = other.locator('script[type=module][src]').first();
      const old = await entry.getAttribute('src');
      await open(page);
      await budget(page).selectOption(model.food.id);
      await amount(page).fill('18');
      // A window from before TASK-231 still imports this one file after
      // activation. Only the outgoing worker has a copy.
      const legacy = '/assets/send-spend-previous.js';
      await page.evaluate(async (path) => {
        const name = (await caches.keys()).find((key) => key.includes('precache'))!;
        const cache = await caches.open(name);
        await cache.put(
          path,
          new Response('window.legacySender = true', {
            headers: { 'Content-Type': 'text/javascript' },
          }),
        );
      }, legacy);
      server.replaceScripts();
      expect((await context.request.get(server.origin + old)).status()).toBe(404);
      await page.evaluate(async () => {
        await (await navigator.serviceWorker.getRegistration())!.update();
      });
      const update = other.getByRole('button', { name: 'Обновить', exact: true });
      await expect(update).toBeVisible({ timeout: 20000 });
      await lose(page);
      await lose(other);
      await record(page);
      expect((await queue(page))?.count).toBe(1);
      await open(page);
      await amount(page).fill('23');
      await update.click({ timeout: 20000 });
      await other
        .getByRole('alertdialog')
        .getByRole('button', { name: 'Обновить', exact: true })
        .click();
      await expect(entry).toHaveAttribute('src', /^\/next\//, { timeout: 20000 });
      await expect(other.getByTestId('capital-total')).toBeVisible();
      await expect(amount(page)).toHaveValue('23');
      expect((await queue(other))?.count).toBe(1);
      expect((await context.request.get(server.origin + legacy)).status()).toBe(404);
      await page.addScriptTag({ url: server.origin + legacy, type: 'module' });
      expect(await page.evaluate(() => 'legacySender' in window)).toBe(true);
      // A new build must not rely on that one-time compatibility copy.
      let senderRequests = 0;
      page.on('request', (request) => {
        if (new URL(request.url()).pathname.startsWith('/assets/send-')) senderRequests++;
      });
      await expect(page.getByTestId('dash-capital')).toContainText(/примерно/i);
      await find(page);
      await find(other);
      await expect.poll(async () => (await model.list()).length, { timeout: 10000 }).toBe(1);
      await expect.poll(async () => (await queue(page))?.count).toBe(0);
      await expect(amount(page)).toHaveValue('23');
      for (const p of [page, other]) {
        await expect(p.getByTestId('unsaved-notice')).toHaveCount(0);
        await expect(p.getByTestId('capital-total')).toContainText('1 394,90');
      }
      expect(server.asked('/__api/spends')).toBe(1);
      expect(senderRequests).toBe(0);
      expect(await model.list()).toHaveLength(1);
    } finally {
      server.close();
    }
  });

  for (const lastRead of [false, true])
    test(
      lastRead
        ? 'the last cache read restores an offline purchase before reconnecting'
        : 'a purchase starts offline and drains without fetching another script',
      async ({ page, context, environment, person, browserName }) => {
        test.setTimeout(60_000);
        const model = await setup(person);
        let down = false;
        const server = await silentServer(environment.api, () => (down ? 'cut' : undefined));
        try {
          await throughServer(context, environment.api);
          await canLose(context, environment.api);
          await page.goto(server.origin + '/sign-in');
          await expect
            .poll(() => page.evaluate(() => !!navigator.serviceWorker.controller), {
              timeout: 20000,
            })
            .toBe(true);
          await page.evaluate(
            ({ name, value }) => localStorage.setItem(name, value),
            storageState(await person.session()).origins[0]!.localStorage[0]!,
          );
          await page.goto(server.origin + '/');
          const total = page.getByTestId('dash-capital');
          await expect(page.getByTestId('capital-total')).toBeVisible();
          await open(page);
          await budget(page).selectOption(model.food.id);
          await amount(page).fill('18');
          down = true;
          await lose(page);
          // WebKit's offline flag also blocks the worker. Cutting the static
          // server above still forces it to serve the new page from its cache.
          if (browserName === 'chromium') await context.setOffline(true);
          // Leave in the very frame that promises the write is durable.
          await page.evaluate(() => {
            const watch = new MutationObserver(() => {
              if (!document.body.textContent?.includes('Сохранено на устройстве')) return;
              watch.disconnect();
              location.replace('about:blank');
            });
            watch.observe(document.body, { childList: true, subtree: true, characterData: true });
          });
          await save(page).click();
          await page.waitForURL('about:blank', { timeout: 5000 });
          if (lastRead) {
            await page.addInitScript(() => {
              // A lost connection followed by a silent open forces the read-only
              // fallback. Nothing else should have to wake the offline queue.
              Object.defineProperty(window, 'indexedDB', { value: indexedDB });
              const open = indexedDB.open.bind(indexedDB);
              let attempts = 0;
              indexedDB.open = (name, version) => {
                if (name === 'keyval-store') {
                  attempts++;
                  if (attempts === 1) throw new DOMException('Connection lost', 'UnknownError');
                  if (attempts === 2) return {} as IDBOpenDBRequest;
                  if (attempts === 3) document.documentElement.dataset.lastRead = 'true';
                }
                return open(name, version);
              };
            });
          }
          await page.goto(server.origin + '/');
          await expect(total).toContainText(/примерно/i);
          await expect(page.getByTestId('capital-total')).toContainText('1 394,90');
          if (lastRead)
            await expect(page.locator('html')).toHaveAttribute('data-last-read', 'true');
          expect(await model.list()).toHaveLength(0);
          if (browserName === 'chromium') await context.setOffline(false);
          await find(page);
          await expect.poll(async () => (await model.list()).length, { timeout: 15000 }).toBe(1);
          await expect(total).not.toContainText(/примерно/i);
          expect(await model.balance()).toBe('1394.90');
          expect(await model.list()).toHaveLength(1);
        } finally {
          server.close();
        }
      },
    );
});

test('a budget follows a split, an offline purchase, restart, correction and deletion', async ({
  page,
  person,
  context,
  environment,
}) => {
  test.setTimeout(90000);
  await page.setViewportSize({ width: 390, height: 844 });
  await canLose(context, environment.api);
  await person.api('PATCH', '/me', { defaultCurrency: 'USD', reportingCurrencies: ['USD'] });
  const a = await card(person, 'Карта', 'USD', 2);
  await closedAt(person, ago(1), [{ account: a.id, amount: '1412.90', currency: 'USD' }], {
    planned_outgo_usd: '1000',
  });
  const add = async (name: string) =>
    (await (
      await person.api('POST', '/budgets', {
        name,
        currency: 'USD',
        monthlyLimit: '500',
        activeFrom: '2024-01-01',
      })
    ).json()) as { id: string };
  const food = await add('Продукты');
  const cafe = await add('Кафе');
  const list = async () =>
    ((await (await person.api('GET', '/spends')).json()) as SpendsPage).items;
  const server = async (balance: string, foodTotal: string, count: number) => {
    const rows = await list();
    expect(rows).toHaveLength(count);
    const sum = (id: string) =>
      rows
        .filter((r) => r.budgetId === id)
        .reduce((n, r) => n.plus(r.budgetAmount!), new Decimal(0))
        .toFixed(2);
    expect(sum(food.id)).toBe(foodTotal);
    expect(sum(cafe.id)).toBe('40.00');
    const accounts = (await (await person.api('GET', '/accounts')).json()) as AccountDto[];
    expect(new Decimal(accounts.find((x) => x.id === a.id)!.balance!).toFixed(2)).toBe(balance);
  };
  const id = (key: string) => page.getByTestId(key);
  const screens = async (total: string, left: string, foodLeft: string, queued = false) => {
    if (new URL(page.url()).pathname !== '/') await id('tab-home').click();
    await expect(id('vessel-headline')).toContainText(left);
    await expect(id('vessel-gone')).toContainText(total);
    await id('tab-plan').click();
    await id('plan-tabs').getByRole('tab', { name: 'Бюджеты' }).click();
    await expect(id('budgets-left')).toContainText(left);
    await expect(id('budgets-recorded')).toContainText(total);
    const row = id('budget-row-' + food.id);
    await expect(row).toContainText(foodLeft);
    await expect(row).toContainText(queued ? 'Ждёт отправки' : 'Продукты');
    await row.click();
    await expect(id('budget-left')).toContainText(foodLeft);
    await expect(id('budget-page').getByText('Ждёт отправки', { exact: false })).toHaveCount(
      queued ? 1 : 0,
    );
  };
  await enter(page, person);
  await id('quick-add').click();
  await amount(page).fill('1292,90');
  await save(page).click();
  await expect(id('distribution')).toBeVisible();
  await page.waitForTimeout(DOUBLE_TAP_MS + 50);
  await page.getByRole('textbox', { name: /Продукты/ }).fill('80');
  await page.getByRole('button', { name: /Кафе/ }).click();
  await save(page).click();
  await expect(id('distribution')).toBeHidden();
  await server('1292.90', '80.00', 2);
  await screens('120', '880', '420');
  await lose(page);
  await id('quick-add').click();
  await expect(budget(page)).toHaveValue(food.id);
  await amount(page).fill('18');
  await question(page).getByRole('radio').last().check();
  await page.waitForTimeout(DOUBLE_TAP_MS + 50);
  await record(page);
  await expect(id('budget-left')).toContainText('402');
  await server('1292.90', '80.00', 2);
  await screens('138', '862', '402', true);
  await page.reload();
  await expect(id('budget-left')).toContainText('402');
  await screens('138', '862', '402', true);
  await server('1292.90', '80.00', 2);
  await find(page);
  await expect.poll(async () => (await list()).length).toBe(3);
  await server('1274.90', '98.00', 3);
  await screens('138', '862', '402');
  const purchase = (await list()).find((s) => s.way === 'debit')!;
  const row = id('spend-row-' + purchase.id);
  await row.click();
  await id('spend-amount').locator('input').fill('45');
  await id('form-submit').click();
  await expect(id('budget-left')).toContainText('375');
  await server('1247.90', '125.00', 3);
  await screens('165', '835', '375');
  await row.click();
  await id('spend-delete').click();
  await id('spend-delete-confirm').click();
  await expect(id('budget-left')).toContainText('420');
  await server('1292.90', '80.00', 2);
  await screens('120', '880', '420');
});

test('a queued purchase under no budget is counted only in loose spending', async ({
  page,
  context,
  environment,
  person,
}) => {
  const model = await setup(person);
  await canLose(context, environment.api);
  await enter(page, person);
  await page.goto('/plan?tab=budgets');
  const loose = page.getByTestId('spends-loose');
  const left = page.getByTestId('budgets-left');
  await expect(left).toContainText('1 000');
  await expect(loose).toHaveCount(0);
  await open(page);
  await lose(page);
  await amount(page).fill('18');
  await record(page);
  await expect(loose).toContainText('18,00');
  await expect(loose).toContainText('Ждёт отправки');
  await expect(left).toContainText('1 000');
  await loose.click();
  const list = page.getByTestId('loose-spends');
  await expect(list).toContainText('Ждёт отправки');
  await expect(list.locator('a[href*="/plan/spends/"]')).toHaveCount(0);
  await find(page);
  await expect.poll(async () => (await model.list()).length).toBe(1);
  await expect(list).not.toContainText('Ждёт отправки');
  await expect(list.locator('a[href*="/plan/spends/"]')).toHaveCount(1);
  await page.goto('/plan?tab=budgets');
  await expect(loose).toContainText('18,00');
  await expect(left).toContainText('1 000');
  expect(await model.balance()).toBe('1394.90');
});
