import type { Page } from '@playwright/test';
import type { AccountDto, SpendDto, SpendsPage } from '@magermoney/contracts';
import { Decimal } from '@magermoney/domain';
import { expect, test, type Person } from './fixtures/local';
import { DOUBLE_TAP_MS } from '../src/shared/layout/double-tap';
import { keyboardStands, textWithReducedMotion, withKeyboard } from './support/phone-keyboard';

test.use({ serviceWorkers: 'block', reducedMotion: 'reduce', hasTouch: true });
const sheet = (page: Page) => page.getByTestId('distribution');
const save = (page: Page) => page.locator('[data-slot="quick-action-confirm"]');
const amount = (page: Page) => page.locator('[data-slot="quick-action-amount"] input');
const rest = (page: Page) => page.getByTestId('distribution-rest');
const problem = (page: Page) => page.getByTestId('distribution-error');
const skip = (page: Page) => page.getByTestId('distribution-skip');
const undo = (page: Page) => page.getByTestId('recorded-undo');
const field = (page: Page) => page.getByRole('textbox', { name: /Продукты/ });
const choose = (page: Page) => page.getByRole('button', { name: /Продукты/ });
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
async function setup(person: Person, api: string, days = 1, marked = true) {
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
  const seen = async () => {
    const { current, stated } = await account();
    const stamp = (entry: typeof current) => entry && { id: entry.id, version: entry.version };
    return { current: stamp(current), stated: stamp(stated) };
  };
  const send = async (method: string, path: string, body?: object, version?: string) => {
    const res = await fetch(api + path, {
      method,
      headers: {
        authorization: 'Bearer ' + (await person.session()).access_token,
        'content-type': 'application/json',
        ...(version ? { 'record-version': version } : { 'idempotency-key': crypto.randomUUID() }),
      },
      body: JSON.stringify(body),
    });
    expect(res.status).toBeLessThan(300);
  };
  return {
    id,
    food,
    account,
    add,
    seen,
    send,
    spend: async () =>
      send('POST', '/spends', {
        way: 'counted',
        accountId: id,
        budgetId: food.id,
        amount: '282.40',
        currency: 'EUR',
        spentOn: day(new Date()),
        seen: await seen(),
      }),
    list: async () => ((await (await person.api('GET', '/spends')).json()) as SpendsPage).items,
    write: async () => person.api('POST', '/accounts/' + id + '/balances', { amount: '1160' }),
    change: async (method = 'PATCH') => {
      const current = (await account()).current!;
      await send(
        method,
        '/balances/' + current.id,
        method === 'DELETE' ? undefined : { amount: '1312.90' },
        current.version,
      );
    },
  };
}
async function enter(page: Page, person: Person) {
  await page.goto('/sign-in');
  await person.openSession(page);
  await page.goto('/');
  await expect(page.getByTestId('home-hide-amounts')).toBeVisible();
}
async function open(page: Page, person: Person) {
  await enter(page, person);
  await page.getByTestId('quick-add').click();
  await amount(page).fill('1292,90');
  await save(page).click();
  await expect(sheet(page)).toBeVisible();
  await page.waitForTimeout(DOUBLE_TAP_MS + 50);
}
const left = (rows: SpendDto[]) =>
  rows.reduce((n, r) => n.minus(r.budgetAmount!), new Decimal(500)).toFixed(2);
test('A1–A3, F9: distribute the fall, then correct a Spend on the other phone', async ({
  page,
  person,
  environment,
}) => {
  const model = await setup(person, environment.api);
  await model.spend();
  await person.api('POST', '/income-sources', {
    name: 'Зарплата',
    grossAmount: '2000',
    currency: 'EUR',
    payDays: [ago(-6).getDate()],
    isPrimary: true,
    activeFrom: '2024-01-01',
  });
  await open(page, person);
  const daily = page.getByTestId('dash-daily');
  await expect(daily).toBeVisible();
  const before = await daily.textContent();
  await expect(
    page.getByRole('dialog', { name: /Ушло.*120,00/ }).getByRole('heading'),
  ).toBeFocused();
  await expect(choose(page)).toContainText('217,60');
  await expect(save(page)).toHaveCount(0);
  await expect(rest(page)).toHaveCount(0);
  await expect(choose(page)).toContainText('Всё');
  await choose(page).click();
  await expect(rest(page)).toHaveCount(0);
  await expect(page.getByTestId('distribution-said')).not.toContainText('Не из бюджетов');
  await field(page).fill('120,01');
  await expect(rest(page)).toContainText(/0,01.*больше/);
  await expect(save(page)).toBeDisabled();
  await expect(rest(page)).toBeInViewport();
  expect(left(await model.list())).toBe('217.60');
  await field(page).fill('80');
  await expect(rest(page)).toContainText(/Не из бюджетов.*40,00/);
  await save(page).click();
  await expect(sheet(page)).toBeHidden();
  await expect(page.getByText(/Записано по бюджетам.*80,00/)).toHaveCount(1);
  await expect(daily).toHaveText(before!);
  const entries = await model.list();
  expect(left(entries)).toBe('137.60');
  const spend = entries.find((x) => x.way === 'balance')!;
  expect(spend.spentOn).toBe(day(new Date()));
  await model.send(
    'PATCH',
    '/spends/' + spend.id,
    { amount: '150', seen: await model.seen() },
    spend.version,
  );
  expect(left(await model.list())).toBe('67.60');
  expect(new Decimal((await model.account()).balance!).toFixed(2)).toBe('1292.90');
  await page.reload();
  await expect(daily).toHaveText(before!);
});
test('two taps allocate everything and a lost answer reuses the whole intent', async ({
  page,
  person,
  environment,
}) => {
  const model = await setup(person, environment.api);
  await open(page, person);
  const calls: { key: string | null; body: string | null }[] = [];
  await page.route('**/spends/from-balance', async (route) => {
    if (route.request().method() !== 'POST') return route.continue();
    calls.push({
      key: await route.request().headerValue('idempotency-key'),
      body: route.request().postData(),
    });
    if (calls.length > 1) return route.continue();
    await route.fetch();
    await route.abort();
  });
  await choose(page).tap();
  await save(page).tap();
  await expect(problem(page)).toContainText('Ответа нет');
  await expect(field(page)).toBeDisabled();
  await skip(page).press('Enter');
  await expect(page.getByRole('alertdialog')).toContainText('Траты могли сохраниться');
  await page.keyboard.press('Escape');
  await save(page).tap();
  await expect(sheet(page)).toBeHidden();
  expect(calls).toHaveLength(2);
  expect(!!calls[0]!.key && !!calls[0]!.body).toBe(true);
  expect(calls[0]).toEqual(calls[1]);
  const entries = await model.list();
  expect(entries).toHaveLength(1);
  expect(left(entries)).toBe('380.00');
});
for (const how of ['changed', 'deleted'] as const)
  test(
    'a balance ' + how + ' remotely keeps the typed split',
    async ({ page, person, environment }) => {
      const model = await setup(person, environment.api);
      await open(page, person);
      await field(page).fill('80');
      await model.change(how === 'deleted' ? 'DELETE' : 'PATCH');
      await save(page).click();
      await expect(problem(page)).toContainText(
        how === 'deleted' ? /Этот остаток удалён/ : /Теперь ушло.*100,00/,
      );
      await expect(field(page)).toHaveValue(/^80/);
      if (how === 'deleted') {
        await expect(page.getByTestId('recorded-line')).toHaveCount(0);
        await expect(save(page)).toHaveCount(0);
        await skip(page).press('Enter');
      } else {
        await expect(rest(page)).toContainText('20,00');
        await save(page).click();
      }
      await expect(sheet(page)).toBeHidden();
      expect(await model.list()).toHaveLength(how === 'deleted' ? 0 : 1);
    },
  );
test('a repeated undo clears its refusal while the server is answering', async ({
  page,
  person,
  environment,
}) => {
  const model = await setup(person, environment.api);
  await open(page, person);
  const hold = Promise.withResolvers<void>();
  let attempts = 0;
  await page.route('**/balances/*', async (route) => {
    if (route.request().method() !== 'DELETE') return route.continue();
    if (++attempts === 1)
      return route.fulfill({ status: 409, json: { code: 'conflict', message: 'Conflict' } });
    await hold.promise;
    await route.continue();
  });
  await undo(page).click();
  await expect(problem(page)).toContainText('Не удалось отменить');
  await undo(page).click();
  try {
    await expect.poll(() => attempts).toBe(2);
    await expect(problem(page)).toBeHidden();
  } finally {
    hold.resolve();
  }
  await expect(sheet(page)).toBeHidden();
  expect(new Decimal((await model.account()).balance!).toFixed(2)).toBe('1412.90');
});

for (const how of ['undo', 'protected', 'moved'] as const)
  test('undo the balance: ' + how, async ({ page, person, environment }) => {
    const model = await setup(person, environment.api);
    await open(page, person);
    if (how === 'protected') await model.spend();
    if (how === 'moved') await model.write();
    await undo(page).click();
    if (how === 'undo') {
      await expect(sheet(page)).toBeHidden();
      expect(new Decimal((await model.account()).balance!).toFixed(2)).toBe('1412.90');
    } else {
      await problem(page)
        .getByRole('button', {
          name: how === 'protected' ? 'Исправить сумму' : 'Записать новый остаток',
        })
        .click();
      await expect(amount(page)).toHaveValue(how === 'protected' ? /1\s?292,9/ : '');
      await amount(page).fill('1340');
      await save(page).click();
      await expect(page.getByTestId('balance-form')).toBeHidden();
      await expect(sheet(page)).toBeHidden();
      expect(new Decimal((await model.account()).balance!).toFixed(2)).toBe('1340.00');
    }
  });
test('while offline the draft stays, closing asks and skipping says nothing', async ({
  page,
  person,
  environment,
  context,
}) => {
  const model = await setup(person, environment.api, 1, false);
  await open(page, person);
  await field(page).fill('38');
  await context.setOffline(true);
  await expect(problem(page)).toContainText('Нужна сеть');
  await expect(save(page)).toBeDisabled();
  await page.locator('[data-slot="quick-action-close"]').press('Enter');
  await expect(page.getByRole('alertdialog')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(field(page)).toHaveValue(/^38/);
  await skip(page).press('Enter');
  await expect(sheet(page)).toBeHidden();
  await context.setOffline(false);
  await expect(page.locator('[data-sonner-toast]')).toHaveCount(0);
  expect(await model.list()).toHaveLength(0);
});
test('a queued balance is never asked about, even when it arrives', async ({
  page,
  person,
  environment,
  context,
}) => {
  const model = await setup(person, environment.api);
  await enter(page, person);
  await page.getByTestId('quick-add').click();
  await amount(page).fill('1292,90');
  await context.setOffline(true);
  await save(page).click();
  await expect(page.getByTestId('balance-form')).toBeHidden();
  await expect(sheet(page)).toHaveCount(0);
  await context.setOffline(false);
  await expect
    .poll(async () => new Decimal((await model.account()).balance!).toFixed(2))
    .toBe('1292.90');
  await expect(sheet(page)).toHaveCount(0);
});
async function round(page: Page, person: Person, api: string) {
  const model = await setup(person, api, 90);
  await card(person, 'Наличные', 'USD', 60);
  await model.add('Кафе', 'USD');
  await enter(page, person);
  await page.goto('/accounts?old=1');
  await page.getByTestId('old-balance-' + model.id).click();
  for (const name of ['На каждый день', 'Наличные']) {
    await expect(page.getByTestId('balance-of')).toHaveText(name);
    await expect(sheet(page)).toHaveCount(0);
    await amount(page).fill('1292,90');
    await save(page).click();
  }
  await expect(sheet(page)).toContainText('1 из 2 · На каждый день');
  await expect(field(page)).toHaveAccessibleName(/EUR/);
}
for (const early of [false, true])
  test(
    'one question per account at the end of a round, early exit ' + early,
    async ({ page, person, environment }) => {
      await round(page, person, environment.api);
      if (early) await page.locator('[data-slot="quick-action-close"]').press('Enter');
      else {
        await skip(page).press('Enter');
        await expect(sheet(page)).toContainText('2 из 2 · Наличные');
        await expect(page.getByRole('textbox', { name: /Кафе/ })).toHaveAccessibleName(/USD/);
        await skip(page).press('Enter');
      }
      await expect(sheet(page)).toBeHidden();
      await expect(page.getByTestId('old-balances')).toBeHidden();
    },
  );
test('the rows and the action fit over a keyboard with twice the text size', async ({
  page,
  person,
  environment,
}) => {
  await page.setViewportSize({ width: 320, height: 640 });
  await withKeyboard(page, 245);
  const model = await setup(person, environment.api);
  await open(page, person);
  await textWithReducedMotion(page, '200%');
  await field(page).fill('80');
  await keyboardStands(page, 245);
  await expect(save(page)).toBeEnabled();
  const box = await save(page).boundingBox();
  expect(box!.y + box!.height).toBeLessThanOrEqual(395);
  expect(await sheet(page).evaluate((n) => n.scrollWidth <= n.clientWidth)).toBe(true);
  await expect
    .poll(async () => {
      const input = await field(page).boundingBox();
      const total = await rest(page).boundingBox();
      return !!input && !!total && input.y >= 0 && input.y + input.height <= total.y + 1;
    })
    .toBe(true);
  const name = await choose(page).boundingBox();
  const value = await field(page).boundingBox();
  expect(name!.y + name!.height).toBeLessThanOrEqual(value!.y + 1);
  await save(page).click();
  await expect(sheet(page)).toBeHidden();
  expect(left(await model.list())).toBe('420.00');
});
test('a budget without a rate cannot take part, the remaining rows still split exactly', async ({
  page,
  person,
  environment,
}) => {
  const model = await setup(person, environment.api);
  await person.api('POST', '/me/currencies', { code: 'GEL' });
  await model.add('Поездки', 'GEL');
  await page.route('**/rates?date=*', (route) =>
    route.fulfill({
      json: [{ base: 'EUR', quote: 'USD', value: '1.2', date: day(new Date()), source: 'manual' }],
    }),
  );
  await open(page, person);
  const missing = page.getByRole('button', { name: /Поездки/ });
  await expect(missing).toContainText('Нет курса для GEL');
  await expect(missing).toBeDisabled();
  await expect(page.getByRole('textbox', { name: /Поездки/ })).toBeDisabled();
  await field(page).fill('80');
  const second = page.getByRole('button', { name: /Рестораны/ });
  await expect(second).toContainText('Остальное');
  await second.press('Space');
  const said = page.getByTestId('distribution-said');
  await expect(said).toHaveAttribute('aria-live', 'polite');
  await expect(said).toHaveText(/Рестораны.*40/);
  await expect(said).not.toContainText('Не из бюджетов');
  await second.press('Space');
  await expect(rest(page)).toContainText('40,00');
  await second.press('Space');
  await save(page).press('Enter');
  await expect(sheet(page)).toBeHidden();
  const rows = await model.list();
  expect(rows.map((r) => new Decimal(r.amount).toFixed(2)).sort()).toEqual(['40.00', '80.00']);
});
test('English words and no confirmation on skip', async ({ page, person, environment }) => {
  await setup(person, environment.api);
  await person.api('PATCH', '/me', { locale: 'en' });
  await open(page, person);
  await expect(sheet(page).getByRole('heading')).toContainText(/120.*What was it for/);
  await expect(skip(page)).toHaveText('Skip');
  await skip(page).press('Enter');
  await expect(sheet(page)).toBeHidden();
  await expect(page.locator('[data-sonner-toast]')).toHaveCount(0);
});

test('if nobody marked an account, two taps still record the full amount', async ({
  page,
  person,
  environment,
}) => {
  const model = await setup(person, environment.api, 1, false);
  await open(page, person);
  await choose(page).tap();
  await save(page).tap();
  await expect(sheet(page)).toBeHidden();
  const rows = await model.list();
  expect(rows).toHaveLength(1);
  expect(left(rows)).toBe('380.00');
});

test('read-only mode leaves the balance and the split intact for a retry', async ({
  page,
  person,
  environment,
}) => {
  const model = await setup(person, environment.api);
  await open(page, person);
  const keys: (string | null)[] = [];
  await page.route('**/spends/from-balance', async (route) => {
    if (route.request().method() !== 'POST') return route.continue();
    keys.push(await route.request().headerValue('idempotency-key'));
    if (keys.length > 1) return route.continue();
    return route.fulfill({
      status: 503,
      json: { code: 'spends_read_only', message: 'Spend writes are temporarily disabled' },
    });
  });
  await field(page).fill('80');
  await save(page).click();
  await expect(problem(page)).toHaveText('Сейчас траты можно только смотреть. Попробуйте позже.');
  await expect(field(page)).toHaveValue(/^80/);
  expect(await model.list()).toHaveLength(0);
  await save(page).click();
  await expect(sheet(page)).toBeHidden();
  expect(keys[0]).toBeTruthy();
  expect(keys).toEqual([keys[0], keys[0]]);
  expect(left(await model.list())).toBe('420.00');
});

test('the first amount leaves the title and the undo button in view on a small phone', async ({
  page,
  person,
  environment,
}) => {
  await page.setViewportSize({ width: 320, height: 640 });
  await withKeyboard(page, 240);
  await setup(person, environment.api);
  await open(page, person);
  await field(page).fill('80');
  await keyboardStands(page, 240);
  await expect(sheet(page).getByRole('heading')).toBeInViewport({ ratio: 1 });
  await expect(undo(page)).toBeInViewport({ ratio: 1 });
  await expect(field(page)).toBeInViewport({ ratio: 1 });
  await expect(save(page)).toBeInViewport({ ratio: 1 });
});

// Hold the second touch past the guard interval. It is the press, not the release, that counts.
for (const target of ['skip', 'close', 'undo'] as const)
  test(
    'a second press cannot activate the next action: ' + target,
    async ({ page, person, environment }) => {
      const circle = target === 'close';
      if (target === 'undo') {
        await page.setViewportSize({ width: 375, height: 667 });
        await withKeyboard(page, 240);
      }
      if (circle) await round(page, person, environment.api);
      else {
        await setup(person, environment.api);
        await enter(page, person);
        await page.getByTestId('quick-add').click();
        await amount(page).fill('1292,90');
      }
      const selector = circle
        ? '[data-slot="quick-action-close"]'
        : target === 'undo'
          ? '[data-testid="recorded-undo"]'
          : '[data-testid="distribution-skip"]';
      await page.evaluate(
        ({ selector, circle, ms }) => {
          const observer = new MutationObserver(() => {
            const next = document.querySelector('[data-testid="distribution"]');
            if (!next || (circle && !next.textContent?.includes('2 из 2'))) return;
            const button = next.querySelector<HTMLButtonElement>(selector);
            if (!button) return;
            observer.disconnect();
            button.dispatchEvent(
              new PointerEvent('pointerdown', { bubbles: true, clientX: 140, clientY: 500 }),
            );
            setTimeout(() => {
              button.click();
              document.documentElement.dataset.pressed = 'yes';
            }, ms + 50);
          });
          observer.observe(document.documentElement, { childList: true, subtree: true });
        },
        { selector, circle, ms: DOUBLE_TAP_MS },
      );
      if (circle) await skip(page).press('Enter');
      else await save(page).click();
      await expect(page.locator('html')).toHaveAttribute('data-pressed', 'yes');
      await expect(sheet(page)).toBeVisible();
      await page.waitForTimeout(DOUBLE_TAP_MS + 50);
      if (target === 'undo') {
        await expect(sheet(page)).toBeVisible();
        const [account] = await (await person.api('GET', '/accounts')).json();
        expect(new Decimal(account.balance).toFixed(2)).toBe('1292.90');
      }
      await page.locator(selector).tap();
      await expect(sheet(page)).toHaveCount(0);
    },
  );

test('the previous day is the day of all purchases in its split', async ({
  page,
  person,
  environment,
}) => {
  const model = await setup(person, environment.api, 5);
  await enter(page, person);
  await page.goto('/accounts/' + model.id);
  await page.getByTestId('account-record').click();
  await amount(page).fill('1292,90');
  const yesterday = day(ago(1));
  await page
    .getByTestId('balance-recorded-at')
    .locator('input')
    .fill(yesterday + 'T12:00');
  await save(page).click();
  await choose(page).press('Enter');
  await save(page).press('Enter');
  await expect(sheet(page)).toHaveCount(0);
  expect((await model.list()).map((s) => s.spentOn)).toEqual([yesterday]);
});

test('a budget read that never answers cannot hold a saved balance', async ({
  page,
  person,
  environment,
}) => {
  const model = await setup(person, environment.api);
  await page.goto('/sign-in');
  await person.openSession(page);
  let reads = 0;
  await page.route('**/budgets', async (route) => {
    reads++;
    await new Promise<void>((resolve) => page.once('close', () => resolve()));
    await route.abort().catch(() => {});
  });
  await page.goto('/accounts/' + model.id);
  await page.getByTestId('account-record').click();
  await amount(page).fill('1292,90');
  await save(page).click();
  await expect(
    page.locator('[data-sonner-toast]').getByRole('button', { name: 'Отменить' }),
  ).toBeVisible({ timeout: 3500 });
  expect(reads).toBeGreaterThan(0);
  await expect(sheet(page)).toHaveCount(0);
  expect(new Decimal((await model.account()).balance!).toFixed(2)).toBe('1292.90');
});

for (const readOnly of [true, false])
  test(
    'a refusal and retry are in view on a short phone at double text size, read only ' + readOnly,
    async ({ page, person, environment }) => {
      await page.setViewportSize({ width: 320, height: 568 });
      const model = await setup(person, environment.api);
      for (const name of ['Такси', 'Одежда', 'Дом']) await model.add(name);
      await open(page, person);
      await textWithReducedMotion(page, '200%');
      await page.route('**/spends/from-balance', (route) =>
        route.request().method() === 'POST'
          ? readOnly
            ? route.fulfill({
                status: 503,
                json: { code: 'spends_read_only', message: 'Unavailable' },
              })
            : route.abort()
          : route.continue(),
      );
      await choose(page).tap();
      await save(page).tap();
      await expect(problem(page)).toContainText(
        readOnly ? 'Сейчас траты можно только смотреть' : 'Ответа нет',
      );
      await expect(save(page)).toHaveText('Повторить');
      await page.evaluate(
        () =>
          new Promise<void>((resolve) =>
            requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
          ),
      );
      await expect(problem(page)).toBeInViewport({ ratio: 1 });
      await expect(save(page)).toBeInViewport({ ratio: 1 });
    },
  );

test('a budget deleted elsewhere is named among the two selected', async ({
  page,
  person,
  environment,
}) => {
  const model = await setup(person, environment.api);
  await open(page, person);
  await field(page).fill('40');
  await page.getByRole('button', { name: /Рестораны/ }).click();
  const list = await (await person.api('GET', '/budgets')).json();
  await model.send(
    'DELETE',
    '/budgets/' + model.food.id,
    undefined,
    list.find((b: { id: string }) => b.id === model.food.id).version,
  );
  await save(page).click();
  await expect(problem(page)).toContainText(/Продукты.*недоступен/);
  await expect(problem(page)).not.toContainText('Рестораны');
  await field(page).fill('');
  await save(page).click();
  await expect(sheet(page)).toHaveCount(0);
  expect(await model.list()).toHaveLength(1);
});

test('the remainder fits beside the budget name over a 320px phone keyboard', async ({
  page,
  person,
  environment,
}) => {
  await page.setViewportSize({ width: 320, height: 640 });
  await withKeyboard(page, 240);
  const model = await setup(person, environment.api);
  await open(page, person);
  await field(page).fill('80');
  await keyboardStands(page, 240);
  const give = page.getByText('Остальное', { exact: true });
  await expect(give).toBeInViewport({ ratio: 1 });
  expect(await give.evaluate((el) => el.clientWidth >= el.scrollWidth - 1)).toBe(true);
  for (const theme of ['light', 'dark']) {
    await page.evaluate((theme) => {
      document.documentElement.dataset.theme = theme;
    }, theme);
    await page.evaluate(() => document.fonts.ready);
    await expect
      .poll(() =>
        give.evaluate((el) => {
          // Composite the real translucent chip over the sheet in sRGB.
          const ctx = document.createElement('canvas').getContext('2d')!;
          const ink = (color: string) => {
            ctx.fillStyle = color;
            ctx.fillRect(0, 0, 1, 1);
          };
          const layers: string[] = [];
          for (let n: Element | null = el; n; n = n.parentElement)
            layers.unshift(getComputedStyle(n).backgroundColor);
          layers.forEach(ink);
          function light() {
            const parts = ctx!.getImageData(0, 0, 1, 1).data.slice(0, 3);
            const [r, g, b] = Array.from(parts, (n) => {
              const c = n / 255;
              return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
            });
            return r! * 0.2126 + g! * 0.7152 + b! * 0.0722 + 0.05;
          }
          const bg = light();
          ink(getComputedStyle(el).color);
          const fg = light();
          return Math.max(bg / fg, fg / bg);
        }),
      )
      .toBeGreaterThanOrEqual(4.5);
  }
  await give.tap();
  await save(page).tap();
  await expect(sheet(page)).toHaveCount(0);
  expect((await model.list()).map((s) => new Decimal(s.amount).toFixed()).sort()).toEqual([
    '40',
    '80',
  ]);
});
for (const [currency, before, after, delta] of [
  ['RUB', '30000', '15000', '15000'],
  ['JPY', '1500000', '265680', '1234320'],
  ['BTC', '1', '0,87654322', '0,12345678'],
] as const)
  test(
    'a split keeps every digit beside the currency code in ' + currency,
    async ({ page, person }) => {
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
      await page.getByTestId('quick-add').click();
      await amount(page).fill(after);
      await save(page).click();
      // Cross-currency rows appear disabled until the rates arrive. Enter
      // would otherwise go to the sheet title while it still has focus.
      await expect(choose(page)).toBeEnabled();
      await choose(page).press('Enter');
      const input = field(page);
      await expect.poll(async () => (await input.inputValue()).replace(/\s/g, '')).toBe(delta);
      await expect(input.locator('..')).toContainText(currency);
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
            expect(await sheet(page).evaluate((s) => s.scrollWidth <= s.clientWidth + 1)).toBe(
              true,
            );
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
    },
  );
