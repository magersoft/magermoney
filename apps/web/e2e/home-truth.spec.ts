import type { Page, Route } from '@playwright/test';
import { expect, test, type Person } from './fixtures/local';
import { client } from './support/demo-user';
import { closedAt } from './support/spends';
import { monthBack } from './support/sheet-months';

/**
 * The large figure of Home on the days it used to be wrong: money that came on
 * the day of the close, a server that does not say when, and an app left open
 * overnight. The rules themselves are tested in `packages/domain`; here they
 * meet the answers of the real API.
 */
const card = (page: Page) => page.getByTestId('dash-vessel');
const headline = (page: Page) => page.getByTestId('vessel-headline');

/** The day here, where the browser is too. */
const today = (now = new Date()) => {
  const two = (n: number) => String(n).padStart(2, '0');
  return `${now.getFullYear()}-${two(now.getMonth() + 1)}-${two(now.getDate())}`;
};
/** Noon of a day so many days from now. */
const inDays = (days: number) => {
  const at = new Date();
  at.setDate(at.getDate() + days);
  at.setHours(12, 0, 0, 0);
  return at;
};

/** Closed at $1 000, on a plan of $600: a moment ago, or on a day before. */
async function closedToday(
  person: Person,
  pay: { grossAmount: string; payDays?: number[] },
  daysAgo = 0,
) {
  await person.api('PATCH', '/me', { defaultCurrency: 'USD', reportingCurrencies: ['USD'] });
  const { id: account } = await person.createAccount(
    'Everyday',
    daysAgo ? inDays(-daysAgo - 1).toISOString() : undefined,
  );
  await person.api('POST', '/budgets', {
    name: 'Everything',
    monthlyLimit: '600',
    currency: 'USD',
    activeFrom: '2024-01-01',
  });
  const source = (await (
    await person.api('POST', '/income-sources', {
      name: 'Work',
      ...pay,
      currency: 'USD',
      defaultAccountId: account,
    })
  ).json()) as { id: string };
  const admin = client('E2E_SUPABASE_SERVICE_ROLE_KEY');
  const id = crypto.randomUUID();
  const insert = async (table: string, row: object) => {
    const { error } = await admin.from(table).insert(row);
    if (error) throw new Error('Could not seed ' + table);
  };
  await insert('snapshots', {
    id,
    user_id: person.id,
    month: monthBack(1).firstDay,
    kind: 'closed',
    taken_on: today(inDays(-daysAgo)),
    planned_outgo_usd: '600',
  });
  await insert('snapshot_balances', {
    snapshot_id: id,
    user_id: person.id,
    account_id: account,
    amount: '1000',
    currency: 'USD',
  });
  return { account, source: source.id };
}

/** Since then $500 has come and $100 has gone. */
async function paidAfterTheClose(person: Person) {
  const { account, source } = await closedToday(person, { grossAmount: '500' });
  await person.api('POST', '/inflows', {
    incomeSourceId: source,
    amount: '500',
    receivedOn: today(),
    accountId: account,
  });
  await person.api('POST', `/accounts/${account}/balances`, { amount: '1400' });
}

async function open(page: Page, person: Person) {
  await page.goto('/sign-in');
  await person.openSession(page);
  await page.goto('/');
}

test('money that came after the close, on its very day, is counted once', async ({
  page,
  person,
}) => {
  await paidAfterTheClose(person);
  await open(page, person);
  await expect(headline(page)).toContainText('500');
  await expect(card(page)).not.toHaveAttribute('data-reason');
  await expect(page.getByTestId('vessel-action')).toHaveCount(0);
});

test('a server that does not say when things were written gets no figure and no second pay', async ({
  page,
  person,
  environment,
}) => {
  await paidAfterTheClose(person);
  const without = (field: string) => async (route: Route) => {
    if (route.request().method() !== 'GET') return route.fallback();
    const response = await route.fetch();
    const text = (await response.text()).replace(new RegExp(`"${field}":"[^"]*",?`, 'g'), '');
    return route.fulfill({ response, body: text.replaceAll(',}', '}') });
  };
  await page.route(`${environment.api}/inflows*`, without('createdAt'));
  await page.route(`${environment.api}/snapshots*`, without('takenAt'));
  await open(page, person);
  await expect(card(page)).toHaveAttribute('data-reason', 'no-order');
  await expect(card(page)).toHaveAttribute('data-state', 'plan');
  await expect(page.getByTestId('vessel-action')).toHaveCount(0);
  await expect(card(page)).not.toContainText('Записать');
});

test('left open overnight, Home is on the new day when it is come back to', async ({
  page,
  person,
  whileOffline,
}) => {
  await paidAfterTheClose(person);
  await open(page, person);
  await expect(headline(page)).toContainText('500');
  const pace = page.getByTestId('vessel-pace');
  await expect(pace).not.toContainText('1-й день');
  await whileOffline(async () => {
    await page.clock.setSystemTime(Date.now() + 24 * 60 * 60 * 1000);
    await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
    await expect(pace).toContainText('1-й день');
  });
});

test('on the pay day Home asks for the pay, and written down it is not on the account twice', async ({
  page,
  person,
}) => {
  /* $200 has come and is in the balance already, $300 has gone; nobody has recorded the pay. */
  const { account } = await closedToday(person, {
    grossAmount: '200',
    payDays: [new Date().getDate()],
  });
  await person.api('POST', `/accounts/${account}/balances`, { amount: '900' });
  await open(page, person);
  await expect(headline(page)).toContainText('500');
  const line = page.getByTestId('vessel-pay-today');
  await expect(line).toContainText('Сегодня день выплаты');
  await expect(card(page)).not.toContainText('В плане');
  /* Nor that less has gone than planned: the pay may be what it is less by. */
  await expect(card(page)).not.toContainText(/меньше, чем по плану|ровно по плану/);

  await page.getByTestId('vessel-pay-action').click();
  const sheet = page.getByRole('dialog');
  await expect(sheet.getByTestId('inflow-account').locator('select')).toHaveValue('');
  /* Why it is empty, and when to choose one all the same. */
  await expect(sheet.getByTestId('inflow-account')).toContainText('Если деньги уже в остатке');
  await sheet.locator('[data-slot="quick-action-amount"] input').fill('200');
  await sheet.getByRole('button', { name: 'Записать', exact: true }).click();

  await expect(headline(page)).toContainText('300');
  await expect(line).toHaveCount(0);
  const accounts = (await (await person.api('GET', '/accounts')).json()) as {
    id: string;
    balance: string;
  }[];
  expect(accounts.find(({ id }) => id === account)?.balance).toBe('900');
});

/** The pay of $200 is due tomorrow. Closed the day before yesterday, at $1 000. */
async function payTomorrow(person: Person, yesterday: string) {
  const { account } = await closedToday(
    person,
    { grossAmount: '200', payDays: [inDays(1).getDate()] },
    2,
  );
  await person.api('POST', `/accounts/${account}/balances`, {
    amount: yesterday,
    recordedAt: inDays(-1).toISOString(),
  });
  return account;
}

test('pay that came the day before is noticed in the balance, and written down once', async ({
  page,
  person,
}) => {
  /* $300 has gone, and then $200 has come: nobody has recorded the pay. */
  const account = await payTomorrow(person, '700');
  // A separate receipt of the very same amount cannot account for this rise.
  const other = await (
    await person.api('POST', '/income-sources', {
      name: 'Studio',
      grossAmount: '200',
      currency: 'USD',
      separate: true,
    })
  ).json();
  await person.api('POST', '/inflows', { incomeSourceId: other.id, amount: '200' });
  await open(page, person);
  await expect(headline(page)).toContainText('300');
  const line = page.getByTestId('vessel-pay-today');
  await expect(line).toHaveCount(0);

  await person.api('POST', `/accounts/${account}/balances`, { amount: '900' });
  await page.reload();
  await expect(headline(page)).toContainText('500');
  await expect(line).toContainText('Возможно, выплата уже на счёте');
  await expect(card(page)).not.toContainText('В плане');

  await page.getByTestId('vessel-pay-action').click();
  const sheet = page.getByRole('dialog');
  await expect(sheet.getByTestId('inflow-account').locator('select')).toHaveValue('');
  await expect(sheet.getByTestId('inflow-source')).toContainText('Work');
  await expect(sheet.getByTestId('inflow-source')).not.toContainText('Studio');
  /* It is in the balance: that is how it was noticed, so nobody is told to choose one. */
  await expect(sheet.getByTestId('inflow-account')).toContainText('счёт не нужен');
  await expect(sheet.getByTestId('inflow-account')).not.toContainText('выберите счёт');
  await sheet.locator('[data-slot="quick-action-amount"] input').fill('200');
  await sheet.getByRole('button', { name: 'Записать', exact: true }).click();

  await expect(headline(page)).toContainText('300');
  await expect(line).toHaveCount(0);
  const accounts = (await (await person.api('GET', '/accounts')).json()) as {
    id: string;
    balance: string;
  }[];
  expect(accounts.find(({ id }) => id === account)?.balance).toBe('900');
});

test('until the history of balances is there, Home says nothing that it would take back', async ({
  page,
  person,
  environment,
  whileOffline,
}) => {
  /* Yesterday $250 of rent and $20 have gone, and $10 today: less than planned. */
  const account = await payTomorrow(person, '730');
  await person.api('POST', '/expenses', {
    name: 'Rent',
    categoryName: 'Home',
    amount: '250',
    currency: 'USD',
    period: 'monthly',
    billingDay: inDays(-1).getDate(),
    isEssential: true,
    activeFrom: '2024-01-01',
  });
  await person.api('POST', `/accounts/${account}/balances`, { amount: '720' });
  let answer = () => {};
  const held = new Promise<void>((resolve) => (answer = resolve));
  await page.route(`${environment.api}/accounts/*/balances*`, async (route) => {
    if (route.request().method() === 'GET') await held;
    return route.fallback();
  });
  await open(page, person);
  await expect(headline(page)).toContainText('570');
  const said = page.getByTestId('vessel-state');
  const pace = page.getByTestId('vessel-pace');
  const quiet = async () => {
    await expect(said).toBeHidden();
    await expect(pace).not.toContainText('по плану');
  };
  const height = async () => (await card(page).boundingBox())?.height;
  await quiet();
  const before = await height();

  /* An ordinary balance: all of it is said, and in the place that was kept. */
  answer();
  await expect(said).toBeVisible();
  await expect(pace).toContainText('по плану');
  expect(await height()).toBe(before);

  /* Written without a connection, the pay is in the balance and in no history yet. */
  const line = page.getByTestId('vessel-pay-today');
  await whileOffline(async () => {
    await page.getByTestId('quick-add').click();
    await page.locator('[data-slot="quick-action-amount"] input').fill('915');
    await page.locator('[data-slot="quick-action-confirm"]').click();
    await expect(page.getByTestId('balance-form')).toBeHidden();
    await expect(headline(page)).toContainText('600');
    await quiet();
    await expect(line).toHaveCount(0);
  });
  await expect(line).toContainText('Возможно, выплата уже на счёте', { timeout: 20_000 });
  await quiet();
});

test.describe('Home on short phones', () => {
  test.use({ serviceWorkers: 'block', hasTouch: true, reducedMotion: 'reduce' });
  for (const old of [false, true])
    test(
      'the account strip leaves the free amount reachable ' +
        (old ? 'after an old balance' : 'on its own'),
      async ({ page, person, environment }) => {
        await paidAfterTheClose(person);
        await page.route(environment.api + '/accounts', async (route) => {
          const response = await route.fetch();
          const rows = await response.json();
          await route.fulfill({
            response,
            json: [
              { ...rows[0], isSpending: true },
              {
                ...rows[0],
                id: '21345321-1123-4234-8123-321453215431',
                name: 'Reserve',
                isSpending: false,
                bank: 'Other',
                balance: '0',
                balanceDeclaredAt: old ? '2020-06-01T10:00:00Z' : rows[0].balanceDeclaredAt,
              },
            ],
          });
        });
        await open(page, person);
        await expect(page.getByTestId('dash-card')).toHaveCount(2);
        await expect(page.getByTestId('old-balances')).toHaveCount(old ? 1 : 0);
        await expect(headline(page)).toContainText('500');
        for (const [width, height, budget] of [
          [320, 568, 2290],
          [360, 640, 2080],
          [390, 844, 1900],
        ] as const) {
          await page.setViewportSize({ width, height });
          await page.evaluate(async () => {
            window.scrollTo(0, 0);
            await document.fonts.ready;
            await new Promise<void>((resolve) =>
              requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
            );
          });
          const mayScroll = old && height < 700;
          const visible = (ids: string[]) =>
            page.evaluate((names) => {
              const box = (id: string) =>
                document.querySelector('[data-testid="' + id + '"]')!.getBoundingClientRect();
              const top = Math.min(box('nav-pill').top, box('quick-add').top);
              return names.every((id) => box(id).top >= 0 && box(id).bottom <= top);
            }, ids);
          expect(
            await page.evaluate(() => document.documentElement.scrollHeight),
          ).toBeLessThanOrEqual(budget);
          expect(
            await visible(['dash-capital', 'dash-since', ...(old ? ['old-balances'] : [])]),
          ).toBe(true);
          expect(await page.evaluate(() => scrollY)).toBe(0);
          if (mayScroll)
            await headline(page).evaluate((el) =>
              el.scrollIntoView({ block: 'center', behavior: 'instant' }),
            );
          expect(await visible(['vessel-headline'])).toBe(true);
        }
      },
    );
});

async function paydays(page: Page) {
  const button = page.getByRole('button', { name: 'Настроить выплаты' });
  await expect(button).toBeVisible();
  const box = await button.boundingBox();
  // Layout coordinates are fractional even for a whole 44 px target.
  expect(box!.width).toBeGreaterThanOrEqual(43.9);
  expect(box!.height).toBeGreaterThanOrEqual(43.9);
  await button.click();
  const panel = page.getByRole('dialog', { name: 'Выплаты', exact: true });
  await expect(panel).toBeVisible();
  return panel;
}
test('the payday date stays whole below the pencil at double text size', async ({
  page,
  person,
}) => {
  await person.createAccount('Daily');
  await person.api('POST', '/income-sources', {
    name: 'Studio',
    grossAmount: '60',
    currency: 'USD',
    payDays: [10],
    activeFrom: today(),
  });
  await page.setViewportSize({ width: 320, height: 844 });
  await open(page, person);
  await page.evaluate(() => (document.documentElement.style.fontSize = '200%'));
  const date = page.getByTestId('dash-payday').locator('time');
  await expect(date).toBeVisible();
  expect(
    await date.evaluate(async (el) => {
      await document.fonts.ready;
      const rects = el.getClientRects();
      const card = el.closest('section')!.getBoundingClientRect();
      return rects.length === 1 && rects[0]!.right <= card.right;
    }),
  ).toBe(true);
});

test.describe('the calendar pencil by touch', () => {
  test.use({ hasTouch: true });
  test('a double tap leaves the payments sheet open', async ({ page, person }) => {
    await person.createAccount('Daily');
    await open(page, person);
    const pencil = page.getByTestId('payday-settings');
    await pencil.scrollIntoViewIfNeeded();
    const box = (await pencil.boundingBox())!;
    const tap = () => page.touchscreen.tap(box.x + box.width / 2, box.y + box.height / 2);
    await tap();
    await tap();
    const panel = page.getByTestId('paydays-sheet');
    await expect(panel).toBeVisible();
    await expect(panel).toHaveAttribute('data-state', 'open');
    await panel.getByRole('link').click();
    await expect(page).toHaveURL(/plan.*income/);
  });
});

test('the pencil is available with amounts hidden and without a payment schedule', async ({
  page,
  person,
}) => {
  await person.createAccount('Daily');
  await open(page, person);
  await page.getByTestId('home-hide-amounts').click();
  const panel = await paydays(page);
  await expect(page.getByTestId('home-hide-amounts')).toHaveAttribute('aria-pressed', 'true');
  await expect(panel.getByRole('combobox')).toHaveCount(0);
  await panel.getByRole('link').click();
  await expect(page).toHaveURL(/\/plan\?tab=income$/);
});
test('choosing the third date asks once, keeps the selected payday and opens the source', async ({
  page,
  person,
}) => {
  await person.createAccount('Daily');
  const work = await (
    await person.api('POST', '/income-sources', {
      name: 'Studio',
      grossAmount: '60',
      currency: 'USD',
      payDays: [10, 25],
      isPrimary: true,
      activeFrom: today(),
    })
  ).json();
  await open(page, person);
  const panel = await paydays(page);
  const select = panel.getByRole('combobox', { name: 'Следующая выплата' });
  const dates = await select
    .locator('option')
    .evaluateAll((rows) => rows.map((row) => row.getAttribute('value')!));
  await select.selectOption(dates[2]!);
  await expect(panel.getByTestId('payday-included')).toHaveText('Они уже входят в записанное');
  const through = async () =>
    (await (await person.api('GET', '/income-sources')).json())[0].paidThrough;
  expect(await through()).toBeNull();
  await panel.getByTestId('payday-included').click();
  await expect.poll(through).toBe(dates[1]);
  await expect(select).toHaveValue(dates[2]!);
  await panel.getByRole('link', { name: 'Studio' }).click();
  await expect(page).toHaveURL(new RegExp('/plan/income/' + work.id + '$'));
  await expect(page.getByTestId('next-payday').locator('select')).toHaveValue(dates[2]!);
});

test('without a primary, Home follows the earliest personal schedule and remembers an offline advance', async ({
  page,
  person,
  whileOffline,
}) => {
  await person.createAccount('Daily');
  const base = { grossAmount: '60', currency: 'USD' };
  await person.api('POST', '/income-sources', {
    ...base,
    name: 'Other',
    payDays: [inDays(0).getDate()],
    separate: true,
  });
  await person.api('POST', '/income-sources', {
    ...base,
    name: 'Later',
    payDays: [inDays(4).getDate()],
  });
  const first = today(inDays(1));
  const work = await (
    await person.api('POST', '/income-sources', {
      ...base,
      name: 'Work',
      payDays: [inDays(1).getDate()],
    })
  ).json();
  const through = async () =>
    (await (await person.api('GET', '/income-sources')).json()).find(
      (s: { id: string }) => s.id === work.id,
    ).paidThrough;
  await person.api('POST', '/inflows', {
    incomeSourceId: work.id,
    amount: '120',
    receivedOn: today(),
  });
  await open(page, person);
  const countdown = page.getByTestId('dash-payday');
  await expect(countdown).toContainText('Work');
  await expect(page.getByTestId('next-payday')).toHaveCount(0);
  await page.getByTestId('dash-day-' + first).click();
  await expect(page.getByTestId('payday-mark')).toHaveCount(0);
  const panel = await paydays(page);
  await expect(panel.getByRole('combobox')).toHaveCount(2);
  const select = panel.getByRole('region', { name: 'Work' }).getByRole('combobox');
  await whileOffline(async () => {
    await select.selectOption({ index: 1 });
    await expect(countdown).toContainText('Later');
    await expect(page.getByTestId('payday-undo')).toBeEnabled();
    expect(await through()).toBeNull();
  });
  await expect.poll(through).toBe(first);
  await page.reload();
  await expect(countdown).toContainText('Later');
  await paydays(page);
  await page.getByTestId('payday-undo').click();
  await expect.poll(through).toBeNull();
  await expect(countdown).toContainText('Work');
  expect(await (await person.api('GET', '/inflows')).json()).toHaveLength(1);
});

test('daily spending follows the account switch, a fresh balance and the selected payday', async ({
  page,
  person,
  browserName,
}) => {
  await person.api('PATCH', '/me', { defaultCurrency: 'USD', reportingCurrencies: ['USD'] });
  const account = await person.createAccount('Daily');
  await person.api('POST', '/income-sources', {
    name: 'Studio',
    grossAmount: '60',
    currency: 'USD',
    payDays: [inDays(1).getDate(), inDays(4).getDate()].sort((a, b) => a - b),
    activeFrom: today(),
  });
  await person.api('POST', '/expenses', {
    name: 'Gym',
    categoryName: 'Fitness',
    amount: '100',
    currency: 'USD',
    period: 'monthly',
    billingDay: inDays(2).getDate(),
    activeFrom: today(inDays(2)),
    isEssential: true,
  });
  await open(page, person);
  const daily = page.getByTestId('dash-daily');
  const details = page.getByTestId('dash-spending');
  await expect(details).toContainText('Расходный счёт');
  await expect(daily).toHaveCount(0);
  await page.goto('/accounts/' + account.id + '/edit');
  await page.getByTestId('form-spending').getByRole('switch').click();
  await page.getByTestId('form-submit').click();
  await expect(page.getByTestId('form-spending')).toHaveCount(0);
  await page.goto('/');
  const visible = daily.locator('[data-amount] > [aria-hidden=true]');
  await expect(visible).toHaveText('$734,29');
  await expect(details).not.toContainText('без вычета списаний');
  await page.getByTestId('payday-settings').press(browserName === 'webkit' ? 'Alt+Tab' : 'Tab');
  await expect(details).toBeFocused();
  await expect(details).toHaveAccessibleName(/734,29.*1 счёт для трат.*Самый давний остаток на/);
  await expect(details).toHaveAttribute('href', '/accounts/' + account.id);
  await page.getByTestId('quick-add').click();
  await page.locator('[data-slot="quick-action-amount"] input').fill('900');
  await page.locator('[data-slot="quick-action-confirm"]').click();
  await expect(visible).toHaveText('$900,00');
  const panel = await paydays(page);
  await panel.getByRole('combobox').selectOption(today(inDays(4)));
  await panel.getByTestId('payday-included').click();
  await expect(panel.getByTestId('payday-undo')).toBeVisible();
  await panel.locator('[data-slot="sheet-close"]').click();
  await expect(page.getByTestId('dash-days')).toHaveText('До зарплаты 4 дня');
  await expect(visible).toHaveText('$225,00');
  await expect(daily.locator('.sr-only')).toHaveText(/225,00/);
  await expect(details).toHaveAccessibleName(/900,00.*1 счёт для трат.*без вычета списаний/);
  await page.evaluate(() => document.fonts.ready);
  const height = (await details.boundingBox())!.height;
  expect(height).toBeGreaterThanOrEqual(43.9);
  expect(height).toBeLessThanOrEqual(44.1);
  await page.setViewportSize({ width: 320, height: 568 });
  await page.evaluate(() => {
    document.documentElement.style.fontSize = '200%';
  });
  const calendar = page.getByTestId('dash-calendar');
  await expect(calendar).toBeVisible();
  expect(
    await calendar
      .locator('[data-testid^="dash-"]')
      .evaluateAll((els) =>
        els
          .filter((el) => el.scrollWidth > el.clientWidth + 1)
          .map((el) => el.getAttribute('data-testid')),
      ),
  ).toEqual([]);
});

test('one early receipt covers two dates of the primary schedule and the source can restore both', async ({
  page,
  person,
}) => {
  await person.createAccount('Daily');
  const payDays = [10, 25].includes(inDays(0).getDate()) ? [9, 24] : [10, 25];
  const dates = Array.from({ length: 65 }, (_, i) => inDays(i + 1))
    .filter((day) => payDays.includes(day.getDate()))
    .map((day) => today(day));
  const work = await (
    await person.api('POST', '/income-sources', {
      name: 'Work',
      payDays,
      isPrimary: true,
      grossAmount: '60',
      currency: 'USD',
    })
  ).json();
  await open(page, person);
  await page.getByTestId('dash-day-' + dates[0]).click();
  await expect(page.getByTestId('next-payday')).toHaveCount(0);
  const panel = await paydays(page);
  await expect(panel.getByRole('combobox')).toHaveValue(dates[0]!);
  await panel.locator('[data-slot="sheet-close"]').click();
  await page.getByTestId('quick-add').click();
  await page.getByTestId('segment-inflow').click();
  await page.locator('[data-slot="quick-action-amount"] input').fill('60');
  await page.getByTestId('inflow-next-payday').locator('select').selectOption(dates[2]!);
  await page.locator('[data-slot="quick-action-confirm"]').click();
  await expect(page.getByTestId('inflow-form')).toBeHidden();
  await expect(page.getByTestId('dash-day-' + dates[0])).not.toHaveAttribute('aria-label', /Work/);
  const through = async () =>
    (await (await person.api('GET', '/income-sources')).json())[0].paidThrough;
  await expect.poll(through).toBe(dates[1]);
  await page.goto('/plan/income/' + work.id);
  const picker = page.getByTestId('next-payday').locator('select');
  await expect(picker).toHaveValue(dates[2]!);
  await page.getByTestId('payday-undo').click();
  await expect.poll(through).toBeNull();
  await expect(picker).toHaveValue(dates[0]!);
  await picker.selectOption(dates[2]!);
  await expect.poll(through).toBe(dates[1]);
  expect(await (await person.api('GET', '/inflows')).json()).toHaveLength(1);
});

test.describe('concurrent pay dates', () => {
  test.use({ serviceWorkers: 'block' });

  async function schedules(page: Page, person: Person, names: string[]) {
    await person.createAccount('Daily');
    for (const name of names) {
      await person.api('POST', '/income-sources', {
        name,
        grossAmount: '60',
        currency: 'USD',
        payDays: [inDays(1).getDate()],
        activeFrom: today(),
      });
    }
    await open(page, person);
    return paydays(page);
  }

  async function recordAdvance(page: Page, name: string) {
    const source = page.getByRole('region', { name, exact: true });
    await source.getByRole('combobox').selectOption({ index: 1 });
    await source.getByTestId('payday-record').press('Enter');
    await page.locator('[data-slot="quick-action-amount"] input').fill('60');
    await page.locator('[data-slot="quick-action-confirm"]').click();
  }

  test('reopening payments clears the previous undo toast', async ({ page, person }) => {
    const panel = await schedules(page, person, ['Studio']);
    await recordAdvance(page, 'Studio');
    await expect(panel).toBeHidden();
    const toast = page.locator('[data-sonner-toast]');
    await expect(toast.getByRole('button', { name: 'Отменить' })).toBeVisible();
    await paydays(page);
    await expect(toast).toHaveCount(0);
    await expect(panel.getByTestId('payday-undo')).toBeVisible();
    expect(await (await person.api('GET', '/inflows')).json()).toHaveLength(1);
  });

  test('a late receipt puts undo in reopened payments and leaves it open', async ({
    page,
    person,
    environment,
  }) => {
    const panel = await schedules(page, person, ['Studio']);
    const endpoint = environment.api + '/inflows';
    let answer!: () => void;
    const held = new Promise<void>((resolve) => (answer = resolve));
    await page.route(endpoint, async (route) => {
      if (route.request().method() === 'POST') await held;
      await route.continue();
    });
    try {
      const sent = page.waitForRequest((req) => req.url() === endpoint && req.method() === 'POST');
      await recordAdvance(page, 'Studio');
      await sent;
      await page.keyboard.press('Escape');
      await expect(page.getByTestId('inflow-form')).toBeHidden();
      await page.keyboard.press('Escape');
      await expect(panel).toBeHidden();
      await paydays(page);
    } finally {
      answer();
    }
    const count = async () => (await (await person.api('GET', '/inflows')).json()).length;
    await expect.poll(count).toBe(1);
    await panel.getByTestId('recorded-undo').click();
    await expect.poll(count).toBe(0);
    await expect(panel).toBeVisible();
  });

  test('recording one source leaves the other payday question open', async ({ page, person }) => {
    const panel = await schedules(page, person, ['Studio', 'Shop']);
    const shop = panel.getByRole('region', { name: 'Shop' });
    await shop.getByRole('combobox').selectOption({ index: 2 });
    const choice = shop.getByTestId('payday-choice');
    await expect(choice).toBeVisible();
    const selected = await choice.innerText();
    await recordAdvance(page, 'Studio');
    await expect(page.getByTestId('inflow-form')).toBeHidden();
    await expect(panel.getByTestId('recorded-undo')).toBeVisible();
    await expect(choice).toHaveText(selected);
    await expect(shop.getByTestId('payday-included')).toBeVisible();
    await expect(shop.getByTestId('payday-undo')).toHaveCount(0);
  });

  test('a late calendar choice cannot replace the next date saved in another tab', async ({
    page,
    person,
    environment,
    otherTab,
  }) => {
    await person.createAccount('Daily');
    const work = await (
      await person.api('POST', '/income-sources', {
        name: 'Work',
        grossAmount: '60',
        currency: 'USD',
        payDays: [inDays(1).getDate()],
      })
    ).json();
    await person.api('POST', '/inflows', {
      incomeSourceId: work.id,
      amount: '120',
      receivedOn: today(),
    });
    await open(page, person);
    await paydays(page);
    const picker = page.getByTestId('next-payday').locator('select');
    await expect(picker).toBeVisible();
    const dates = await picker
      .locator('option')
      .evaluateAll((rows) => rows.map((row) => row.getAttribute('value')!));
    const tab = await otherTab('/plan/income/' + work.id);
    const sourcePicker = tab.getByTestId('next-payday').locator('select');
    await expect(sourcePicker).toHaveValue(dates[0]!);
    const endpoint = environment.api + '/income-sources/' + work.id;
    // The calendar still has the answer it saw before the source was changed.
    const list = environment.api + '/income-sources';
    const old = await (await person.api('GET', '/income-sources')).json();
    await page.route(list, (route) => route.fulfill({ json: old }));
    await sourcePicker.selectOption(dates[1]!);
    const through = async () =>
      (await (await person.api('GET', '/income-sources')).json())[0].paidThrough;
    await expect.poll(through).toBe(dates[0]);
    const refusal = page.waitForResponse(
      (res) => res.url() === endpoint && res.request().method() === 'PATCH',
    );
    await expect(picker).toHaveValue(dates[0]!);
    await page.unroute(list);
    await picker.selectOption(dates[2]!);
    expect((await refusal).status()).toBe(409);
    await expect(page.getByTestId('payday-undo')).toBeEnabled();
    await page.reload();
    await paydays(page);
    await expect(page.getByTestId('payday-undo')).toBeVisible();
    expect(await through()).toBe(dates[0]);
  });
});

async function holdDeviceWrite(page: Page) {
  await page.evaluate(() => {
    const put = IDBObjectStore.prototype.put;
    let hold = true;
    document.addEventListener('release-write', () => (hold = false), { once: true });
    IDBObjectStore.prototype.put = function (value, key) {
      if (key === 'REACT_QUERY_OFFLINE_CACHE' && hold) {
        const wait = () => {
          if (hold) this.get('wait').onsuccess = wait;
        };
        wait();
      }
      return put.call(this, value, key);
    };
  });
}

for (const offline of [false, true]) {
  test(
    'the last stale balance from Budgets confirms the save, offline ' + offline,
    async ({ page, person, whileOffline }) => {
      await page.clock.setSystemTime(new Date('2026-09-16T12:00:00Z'));
      await person.api('PATCH', '/me', { defaultCurrency: 'USD', reportingCurrencies: ['USD'] });
      const { id } = await person.createAccount('Daily', '2026-08-01T10:00:00Z');
      await person.api('POST', '/accounts/' + id + '/balances', {
        // A rise does not open the separate question about how a fall was spent.
        amount: '900',
        recordedAt: '2026-08-02T10:00:00Z',
      });
      await closedAt(
        person,
        new Date('2026-09-13T10:00:00Z'),
        [{ account: id, amount: '1000', currency: 'USD' }],
        { planned_outgo_usd: '600' },
      );
      await person.api('POST', '/budgets', {
        name: 'Everything',
        monthlyLimit: '600',
        currency: 'USD',
        activeFrom: '2024-01-01',
      });
      await page.goto('/sign-in');
      await person.openSession(page);
      await page.goto('/plan?tab=budgets');
      const action = page.getByTestId('gone-action');
      await expect(action).toContainText('Обновить остатки');
      await action.click();
      await page.locator('[data-slot="quick-action-amount"] input').fill('980');
      const save = async () => {
        if (offline) await holdDeviceWrite(page);
        await page.locator('[data-slot="quick-action-confirm"]').click();
        await expect(page.getByTestId('gone-from-accounts')).toContainText('20');
        if (offline) {
          await expect(page.getByTestId('balance-form')).toBeVisible();
          await page.evaluate(() => document.dispatchEvent(new Event('release-write')));
        }
        await expect(page.getByTestId('balance-form')).toBeHidden();
        const toast = page.locator('[data-sonner-toast]');
        if (offline) await expect(toast).toContainText('Сохранено на устройстве');
        else await expect(toast.getByRole('button', { name: 'Отменить' })).toBeVisible();
      };
      if (offline) await whileOffline(save);
      else await save();
    },
  );
}

test('the receipt in the budget breakdown stays open until saved offline', async ({
  page,
  person,
  whileOffline,
}) => {
  await page.clock.setSystemTime(new Date('2026-09-16T12:00:00Z'));
  await person.api('PATCH', '/me', { defaultCurrency: 'USD', reportingCurrencies: ['USD'] });
  const { id } = await person.createAccount('Daily', '2026-09-10T10:00:00Z');
  await closedAt(
    person,
    new Date('2026-09-13T10:00:00Z'),
    [{ account: id, amount: '1000', currency: 'USD' }],
    { planned_outgo_usd: '600' },
  );
  await person.api('POST', '/budgets', {
    name: 'Everything',
    monthlyLimit: '600',
    currency: 'USD',
    activeFrom: '2024-01-01',
  });
  await person.api('POST', '/income-sources', {
    name: 'Work',
    grossAmount: '200',
    currency: 'USD',
    activeFrom: '2026-09-01',
  });
  await person.api('POST', '/accounts/' + id + '/balances', {
    amount: '1100',
    recordedAt: '2026-09-16T10:00:00Z',
  });
  await page.goto('/sign-in');
  await person.openSession(page);
  await page.goto('/plan?tab=budgets');
  await page.getByTestId('gone-action').click();
  await page.locator('[data-slot="quick-action-amount"] input').fill('200');
  await whileOffline(async () => {
    await holdDeviceWrite(page);
    await page.locator('[data-slot="quick-action-confirm"]').click();
    await expect(page.getByTestId('gone-from-accounts')).toContainText('100');
    await expect(page.getByTestId('inflow-form')).toBeVisible();
    await page.evaluate(() => document.dispatchEvent(new Event('release-write')));
    await expect(page.getByTestId('inflow-form')).toBeHidden();
  });
});

test('a final early receipt and its mark travel together from the offline sheet', async ({
  page,
  person,
  whileOffline,
}) => {
  await page.clock.setSystemTime(new Date('2026-09-16T12:00:00Z'));
  await person.createAccount('Daily', '2026-09-12T10:00:00Z');
  const last = '2026-09-17';
  await person.api('POST', '/income-sources', {
    name: 'Work',
    grossAmount: '60',
    currency: 'USD',
    payDays: [17],
    activeFrom: '2026-09-01',
    activeTo: last,
  });
  const through = async () =>
    (await (await person.api('GET', '/income-sources')).json())[0].paidThrough;
  const count = async () => (await (await person.api('GET', '/inflows')).json()).length;
  await open(page, person);
  await expect(page.getByTestId('dash-payday')).toContainText('Work');
  const panel = await paydays(page);
  await panel.getByRole('combobox').selectOption({ index: 1 });
  // Two immediate pointer taps are one gesture on the newly opened question.
  await page.getByTestId('payday-record').press('Enter');
  await page.locator('[data-slot="quick-action-amount"] input').fill('59');
  const choice = page.getByTestId('inflow-next-payday').locator('select');
  await expect(choice).toHaveValue('received');
  await whileOffline(async () => {
    await choice.selectOption({ label: 'Уже получена' });
    // Marking the final date optimistically removes every further option.
    // The form must live until the write itself is safe on the device.
    await holdDeviceWrite(page);
    await page.locator('[data-slot="quick-action-confirm"]').click();
    await expect(page.getByTestId('dash-payday-setup')).toContainText('Ближайших выплат нет');
    await expect(page.getByTestId('inflow-form')).toBeVisible();
    await page.evaluate(() => document.dispatchEvent(new Event('release-write')));
    await expect(page.getByTestId('inflow-form')).toBeHidden();
    await expect(page.getByTestId('dash-payday-setup')).toContainText('Ближайших выплат нет');
    expect(await through()).toBeNull();
    expect(await count()).toBe(0);
  });
  await expect(panel).toBeHidden();
  await paydays(page);
  await expect.poll(through).toBe(last);
  expect(await count()).toBe(1);
  await page.getByTestId('payday-undo').click();
  await expect.poll(through).toBeNull();
  expect(await count()).toBe(1);
});

test('undo is reachable while the next payday question is open', async ({ page, person }) => {
  await person.createAccount('Daily');
  const past = inDays(-4);
  await person.api('POST', '/income-sources', {
    name: 'Studio',
    currency: 'USD',
    grossAmount: '60',
    payDays: [past.getDate()],
    activeFrom: today(past),
  });
  const count = async () => (await (await person.api('GET', '/inflows')).json()).length;
  await open(page, person);
  const panel = await paydays(page);
  await panel.getByRole('combobox').selectOption({ index: 1 });
  await panel.getByTestId('payday-record').press('Enter');
  await page.locator('[data-slot="quick-action-amount"] input').fill('60');
  await page.locator('[data-slot="quick-action-confirm"]').click();
  await expect(page.getByTestId('inflow-form')).toBeHidden();
  await expect(panel.getByTestId('payday-included')).toBeVisible();
  expect(await count()).toBe(1);
  const undo = page.getByRole('button', { name: 'Отменить', exact: true });
  await undo.focus();
  await expect(undo).toBeFocused();
  await undo.click();
  await expect.poll(count).toBe(0);
  await expect(panel.getByTestId('payday-absent')).toBeVisible();
});

test('a late receipt leaves the advance open and undo takes back only the advance and its mark', async ({
  page,
  person,
}) => {
  const account = await person.createAccount('Daily');
  const past = inDays(-4);
  const future = inDays(3);
  const work = await (
    await person.api('POST', '/income-sources', {
      name: 'Work',
      grossAmount: '60',
      currency: 'USD',
      defaultAccountId: account.id,
      payDays: [past.getDate(), future.getDate()],
      activeFrom: today(past),
    })
  ).json();
  const through = async () =>
    (await (await person.api('GET', '/income-sources')).json())[0].paidThrough;
  const count = async () => (await (await person.api('GET', '/inflows')).json()).length;
  await page.setViewportSize({ width: 320, height: 820 });
  await open(page, person);
  const panel = await paydays(page);
  await panel.getByRole('combobox').selectOption({ index: 1 });
  await page.evaluate(() => (document.documentElement.style.fontSize = '200%'));
  for (const name of ['payday-record', 'payday-absent']) {
    const button = page.getByTestId(name);
    await expect(button).toBeVisible();
    expect(
      await button.evaluate(
        (el) => el.scrollWidth <= el.clientWidth + 1 && el.scrollHeight <= el.clientHeight + 1,
      ),
    ).toBe(true);
  }
  await page.evaluate(() => (document.documentElement.style.fontSize = ''));
  const record = page.getByTestId('payday-record');
  await record.press('Enter');
  await expect(page.getByTestId('inflow-date').locator('input')).toHaveValue(today(past));
  await expect(page.getByTestId('inflow-account').locator('select')).toHaveValue('');
  const save = async () => {
    await page.locator('[data-slot="quick-action-amount"] input').fill('30');
    await page.locator('[data-slot="quick-action-confirm"]').click();
    await expect(page.getByTestId('inflow-form')).toBeHidden();
  };
  await save();
  await expect(page.getByTestId('payday-included')).toBeVisible();
  expect(await through()).toBeNull();
  expect(await count()).toBe(1);
  await record.press('Enter');
  await page.getByTestId('inflow-account').locator('select').selectOption({ value: '' });
  await save();
  await expect.poll(through).toBe(today(future));
  await expect(panel).toBeHidden();
  await page.getByRole('button', { name: 'Отменить', exact: true }).click();
  await expect.poll(through).toBeNull();
  expect(await count()).toBe(1);
  await page.goto('/plan/income/' + work.id);
  await expect(page.getByTestId('next-payday').locator('select')).toHaveValue(today(future));
});

for (const screen of ['Home', 'source']) {
  test(`an offline receipt answers the missing payment only once on ${screen}`, async ({
    page,
    person,
    whileOffline,
  }) => {
    await person.createAccount('Daily');
    const past = inDays(-4);
    const work = await (
      await person.api('POST', '/income-sources', {
        name: 'Work',
        grossAmount: '60',
        currency: 'USD',
        payDays: [past.getDate()],
        activeFrom: today(past),
      })
    ).json();
    await open(page, person);
    if (screen === 'source') await page.goto('/plan/income/' + work.id);
    else await paydays(page);
    const mark = page.getByTestId(screen === 'source' ? 'payday-mark' : 'payday-settings');
    await expect(mark).toBeEnabled();
    const receipts = async () => (await (await person.api('GET', '/inflows')).json()).length;
    await whileOffline(async () => {
      if (screen === 'source') await mark.click();
      else await page.getByTestId('next-payday').locator('select').selectOption({ index: 1 });
      await expect(page.getByTestId('payday-absent')).toBeVisible();
      await page.getByTestId('payday-record').press('Enter');
      await expect(page.getByTestId('inflow-date').locator('input')).toHaveValue(today(past));
      await page.locator('[data-slot="quick-action-amount"] input').fill('60');
      await page.locator('[data-slot="quick-action-confirm"]').click();
      await expect(page.getByTestId('inflow-form')).toBeHidden();
      await expect(page.getByTestId('payday-included')).toBeVisible();
      await expect(page.getByTestId('payday-absent')).toHaveCount(0);
      expect(await receipts()).toBe(0);
    });
    await expect.poll(receipts).toBe(1);
    await expect(page.getByTestId('payday-included')).toBeVisible();
    await page.reload();
    await expect(mark).toBeEnabled();
    expect(await receipts()).toBe(1);
    expect((await (await person.api('GET', '/income-sources')).json())[0].paidThrough).toBeNull();
  });

  test(`a second tap on ${screen} asks about the next uncovered share`, async ({
    page,
    person,
  }) => {
    await person.createAccount('Daily');
    const past = inDays(-4);
    const work = await (
      await person.api('POST', '/income-sources', {
        name: 'Work',
        grossAmount: '60',
        currency: 'USD',
        payDays: [past.getDate()],
        activeFrom: today(past),
      })
    ).json();
    await person.api('POST', '/inflows', {
      incomeSourceId: work.id,
      amount: '120',
      receivedOn: today(),
    });
    await open(page, person);
    if (screen === 'source') await page.goto('/plan/income/' + work.id);
    const through = async () =>
      (await (await person.api('GET', '/income-sources')).json())[0].paidThrough;
    if (screen === 'Home') await paydays(page);
    const select = page.getByTestId('next-payday').locator('select');
    await expect(select).toBeVisible();
    const dates = await select
      .locator('option')
      .evaluateAll((rows) => rows.map((row) => row.getAttribute('value')!));
    if (screen === 'source') await page.getByTestId('payday-mark').press('Enter');
    else await select.selectOption({ index: 1 });
    await expect.poll(through).toBe(dates[0]);
    await expect(select).toHaveValue(dates[1]!);
    if (screen === 'source') await page.getByTestId('payday-mark').press('Enter');
    else await select.selectOption({ index: 1 });
    await expect(page.getByTestId('payday-included')).toBeVisible();
    expect(await through()).toBe(dates[0]);
  });
}
