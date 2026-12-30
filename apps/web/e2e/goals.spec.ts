import type { Page } from '@playwright/test';
import { expect, test, type Person } from './fixtures/local';
import { hiddenOnDevice } from './support/privacy';

/**
 * A goal answers whether it is on time (TASK-140), and what is deleted beside
 * it asks first. In Chromium and WebKit, in the built PWA.
 */

type Made = { id: string };
const made = async (person: Person, path: string, body: unknown): Promise<string> =>
  ((await (await person.api('POST', path, body)).json()) as Made).id;

/** The first days of months round this one, in UTC as the server reckons. */
const now = new Date();
const monthAt = (n: number, day: number) =>
  new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + n, day, 12));
const isoDay = (d: Date) => d.toISOString().slice(0, 10);

/** A goal of 6 000 and an account that grew by 500 in every ended month, to 3 000. */
async function saving(person: Person, targetDate: string | null, name = 'Trip') {
  const goal = await made(person, '/goals', {
    name,
    targetAmount: '6000',
    currency: 'USD',
    targetDate,
  });
  const account = await made(person, '/accounts', {
    name: `${name} money`,
    bank: 'Test bank',
    country: 'PT',
    currency: 'USD',
    kind: 'bank_account',
  });
  for (const [i, amount] of ['1500', '2000', '2500', '3000'].entries())
    await person.api('POST', `/accounts/${account}/balances`, {
      amount,
      recordedAt: monthAt(i - 4, 5).toISOString(),
    });
  await person.api('PATCH', `/accounts/${account}`, { goalId: goal });
  return { goal, account };
}
async function enter(page: Page, person: Person) {
  await page.goto('/sign-in');
  await person.openSession(page);
}
const plain = async (page: Page, id: string) =>
  (await page.getByTestId(id).innerText()).replace(/\s+/g, ' ');

test('says whether a goal is on time, what it takes and around which month it gets there', async ({
  page,
  person,
}) => {
  // 3 000 to go at 500 a month is six months: a year is enough, two months are not.
  const enough = isoDay(monthAt(12, 28));
  const early = await saving(person, enough);
  const late = await saving(
    person,
    isoDay(monthAt(2, now.getUTCDate() > 27 ? 27 : now.getUTCDate())),
    'House',
  );
  await enter(page, person);

  await page.goto('/goals');
  // The nearest date stands first.
  await expect(page.locator('h3')).toHaveText(['House', 'Trip']);
  const card = page.getByTestId(`goal-card-${early.goal}`);
  await expect(card).toContainText('Успеваете к сроку');
  await expect(page.getByTestId(`goal-card-${late.goal}`)).toContainText('Опоздаете примерно на 4');

  await card.click();
  // The list leaves first: its cards have verdicts of their own.
  await expect(card).toHaveCount(0);
  const verdict = await plain(page, 'goal-verdict');
  expect(verdict).toContain('Сейчас выходит $ 500.');
  /* Worked out apart from the app: 3 000 over the months and the part of one that are left. */
  const needed = Number(/откладывать \$ ([\d ]+) в месяц/.exec(verdict)![1]!.replace(/ /g, ''));
  const days = (Date.parse(enough) - Date.parse(isoDay(now))) / 86_400_000;
  expect(Math.abs(needed - 3000 / (days / 30.44))).toBeLessThan(5);

  // The owner's date to the day, the forecast by its month and year.
  const month = new Intl.DateTimeFormat('ru', { day: 'numeric', month: 'long', timeZone: 'UTC' });
  const wanted = monthAt(12, 28);
  const deadline = await plain(page, 'goal-deadline');
  expect(deadline).toContain(`Срок ${month.format(wanted)} ${wanted.getUTCFullYear()}`);
  expect(deadline).toMatch(/около [а-я]+ 20\d\d\.$/);

  /* The months are read with the keys, and the words follow. */
  const slider = page.getByTestId('goal-relief').getByRole('slider');
  await slider.focus();
  await page.keyboard.press('ArrowLeft');
  await expect(page.getByTestId('goal-relief-reading')).toContainText('осталось $\u00a03');
  await expect(slider).toHaveAttribute('aria-valuetext', /На счетах цели/);
  await expect(page.locator('.relief-level-label')).toHaveText(/Цель \$\s6\s000/);
});

test('says nothing of the outlook while amounts are hidden, from the first frame', async ({
  page,
  person,
}) => {
  const { goal } = await saving(person, isoDay(monthAt(12, 28)));
  await page.addInitScript(() => {
    const seen = window as unknown as { told: boolean };
    seen.told = false;
    new MutationObserver(() => {
      if (
        /спева|поздае|темп|Осталось|осталось|не хватает|откладыв/.test(
          document.body?.innerText ?? '',
        )
      )
        seen.told = true;
    }).observe(document, { subtree: true, childList: true, characterData: true });
  });
  const told = () => page.evaluate(() => (window as unknown as { told: boolean }).told);
  await enter(page, person);
  await page.goto(`/goals/${goal}`);
  await expect(page.getByTestId('goal-verdict')).toBeVisible();
  // The observer sees them when they are there.
  expect(await told()).toBe(true);

  await page.goto('/');
  const eye = page.getByTestId('home-hide-amounts');
  await eye.click();
  await expect(eye).toHaveAttribute('aria-pressed', 'true');
  await expect.poll(() => hiddenOnDevice(page)).toBe(true);
  for (const path of ['/goals', `/goals/${goal}`]) {
    await page.goto(path);
    await expect(page.locator('main')).toContainText('••••');
    await page.waitForLoadState('networkidle');
    expect(await told()).toBe(false);
    await expect(page.locator('main')).toContainText(`Срок `);
    await expect(page.locator('.relief-level')).toHaveCount(0);
  }
});

test('deletes a source and a valuation only after a yes, by the keyboard alone', async ({
  page,
  person,
}) => {
  const source = await made(person, '/income-sources', {
    name: 'Side job',
    grossAmount: '600',
    currency: 'USD',
    taxRate: '0',
    commissionRate: '0',
    payDays: [12],
    isPrimary: false,
    activeFrom: '2026-01-01',
  });
  const asset = await made(person, '/assets', {
    name: 'Bike',
    currency: 'USD',
    countsInTotal: true,
  });
  for (const [value, valuedOn] of [
    ['900', '2025-03-01'],
    ['800', '2026-03-01'],
  ])
    await person.api('POST', `/assets/${asset}/valuations`, { value, valuedOn });
  await enter(page, person);

  await page.goto(`/plan/income/${source}`);
  const remove = page.getByTestId('source-delete');
  await expect(page.locator('main').getByRole('button').first()).toHaveText('Изменить');
  await remove.focus();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('alertdialog')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('alertdialog')).toHaveCount(0);
  await expect(remove).toBeFocused();
  await person.api('GET', '/income-sources');
  await expect(page.getByTestId('source-title')).toHaveText('Side job');
  const sources = async () =>
    ((await (await person.api('GET', '/income-sources')).json()) as Made[]).map((s) => s.id);
  expect(await sources()).toEqual([source]);
  await page.keyboard.press('Enter');
  await page.getByTestId('source-delete-confirm').focus();
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(/\/plan\?tab=income/);
  expect(await sources()).toEqual([]);

  await page.goto(`/assets/${asset}`);
  const rows = page.getByRole('list', { name: 'История оценок' }).getByRole('button');
  await expect(rows).toHaveCount(2);
  await rows.first().focus();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('alertdialog')).toContainText('снова станет оценка от 1 марта 2025');
  await page.getByTestId('valuation-remove-cancel').press('Enter');
  await expect(rows.first()).toBeFocused();
  await expect(rows).toHaveCount(2);
  await page.keyboard.press('Enter');
  await page.getByTestId('valuation-remove-confirm').press('Enter');
  await expect(rows).toHaveCount(1);
  await expect(page.getByRole('heading', { name: 'История оценок' })).toBeFocused();
});

test('makes a goal with its accounts at once, and shows what is on them before and after a reload', async ({
  page,
  person,
}) => {
  test.setTimeout(90_000);
  const account = async (name: string, balance: string) => {
    const id = await made(person, '/accounts', {
      name,
      bank: 'Test bank',
      country: 'PT',
      currency: 'EUR',
      kind: 'bank_account',
    });
    await person.api('POST', `/accounts/${id}/balances`, { amount: balance });
    return id;
  };
  const [first, second] = [await account('Savings', '1200'), await account('Deposit', '300')];
  const taken = await saving(person, null, 'House');
  await person.api('PATCH', '/goals/' + taken.goal, { targetAmount: '1000' });
  await enter(page, person);

  await page.goto('/goals/new');
  await page.getByTestId('goal-name').getByRole('textbox').fill('Trip');
  await page.getByTestId('goal-target').getByRole('textbox').fill('6000');
  // The mark says in words what it is.
  await expect(page.getByTestId('mark-open')).toContainText('Значок');

  /* By the keyboard: the field, two ticks, and back on the field. */
  const field = page.getByRole('button', { name: /^Счета, необязательно: / });
  await field.focus();
  await page.keyboard.press('Enter');
  const sheet = page.getByRole('dialog');
  await expect(sheet.getByRole('checkbox', { name: /House money/ })).toBeEnabled();
  await expect(sheet).toContainText('Уже привязан к цели «House»');
  for (const name of [/Savings/, /Deposit/]) {
    await sheet.getByRole('checkbox', { name }).focus();
    await page.keyboard.press('Space');
    await expect(sheet.getByRole('checkbox', { name })).toBeChecked();
  }
  await page.keyboard.press('Escape');
  await expect(sheet).toHaveCount(0);
  await expect(field).toBeFocused();
  await expect(field).toHaveAccessibleName('Счета, необязательно: Savings, Deposit');

  /* Somebody takes one of them before this is saved. */
  await person.api('PATCH', `/accounts/${second}`, { goalId: taken.goal });
  const create = page.getByRole('button', { name: 'Создать цель' });
  await create.click();
  await expect(page.getByTestId('goal-accounts')).toContainText('Привязки изменились');
  await expect(field).toBeFocused();
  const goals = async () =>
    ((await (await person.api('GET', '/goals')).json()) as { id: string; name: string }[]).filter(
      (g) => g.name === 'Trip',
    );
  expect(await goals()).toEqual([]);
  await expect(page.getByTestId('goal-preview')).toContainText('House');
  await expect(page.getByTestId('goal-preview')).toContainText(/Trip.*1\s?500/);

  /*
   * The answers are lost on the way, the app's own second try included: the goal
   * is made and the page does not know. Lost in the page itself, since WebKit
   * sends some requests past a route.
   */
  await page.evaluate(() => {
    const loss = Object.assign(window, { losing: true, lost: 0 });
    const real = window.fetch;
    window.fetch = async (input, init) => {
      const answer = await real(input, init);
      const { method, url } = new Request(input, { method: init?.method });
      if (!loss.losing || method !== 'POST' || !url.endsWith('/goals')) return answer;
      loss.lost += 1;
      throw new TypeError('Load failed');
    };
  });
  await create.click();
  /* It tries again by itself for some seconds before it says so. */
  await expect(page.getByRole('alert')).toContainText('всё могло сохраниться', {
    timeout: 20_000,
  });
  expect(await page.evaluate(() => (window as unknown as { lost: number }).lost)).toBeGreaterThan(
    1,
  );
  expect(await goals()).toHaveLength(1);
  await expect(page).toHaveURL(/\/goals\/new$/);
  await expect(page.getByTestId('goal-accounts')).toContainText('Savings, Deposit');
  await page.evaluate(() => Object.assign(window, { losing: false }));
  await create.click();
  await expect(page).toHaveURL(/\/goals\/[0-9a-f-]{36}$/);
  const all = await goals();
  expect(all).toHaveLength(1);
  await expect(page).toHaveURL(new RegExp(all[0]!.id));

  const summed = async () => {
    await expect(page.getByTestId('goal-funded')).toBeVisible();
    expect(await plain(page, 'goal-funded')).toMatch(/1 500[,.]\s?00/);
    await expect(page.getByTestId(`goal-release-${first}`)).toBeVisible();
    await expect(page.getByTestId(`goal-release-${second}`)).toBeVisible();
  };
  await summed();
  await page.reload();
  await summed();
});

test.describe('with accounts that did not load', () => {
  /* A worker that holds the page would hide its requests from the route. */
  test.use({ serviceWorkers: 'block' });

  test('does not say that a goal has no accounts, and names what has kept it', async ({
    page,
    person,
    environment,
  }) => {
    const { goal } = await saving(person, null);
    await enter(page, person);
    const accounts = `${environment.api}/accounts`;
    await page.route(accounts, (route) =>
      route.request().method() === 'GET'
        ? route.fulfill({ status: 500, json: { code: 'INTERNAL', message: '' } })
        : route.fallback(),
    );
    await page.goto(`/goals/${goal}`);
    await page.getByTestId('goal-delete').click();
    const question = page.getByRole('alertdialog');
    await expect(question).toContainText('они не загружены');
    await expect(question).not.toContainText('Счетов у цели нет');
    await page.getByTestId('goal-delete-confirm').click();
    await expect(page.getByText('привязаны счета, которые не загрузились')).toBeVisible();
    const goals = (await (await person.api('GET', '/goals')).json()) as {
      id: string;
      archivedAt: string | null;
    }[];
    expect(goals.find(({ id }) => id === goal)?.archivedAt).toBeNull();
  });
});

test('shares a balance in priority order, previews both totals and names both goals on the account', async ({
  page,
  person,
}) => {
  const { goal, account } = await saving(person, null, 'Резерв');
  await person.api('PATCH', '/goals/' + goal, { targetAmount: '1200' });
  const second = await made(person, '/goals', {
    name: 'Поездка',
    currency: 'USD',
    targetAmount: '4000',
  });
  await enter(page, person);
  await page.goto('/goals/' + second);
  await page.getByTestId('goal-link-open').click();
  const offer = page.getByTestId('link-account-' + account);
  await expect(offer).toContainText(/Резерв.*1\s?200/);
  await expect(offer).toContainText(/Поездка.*1\s?800/);
  await expect(offer).toContainText(/Резерв: было.*3\s?000.*станет.*1\s?200/);
  const saved = page.waitForResponse(
    (r) => r.url().endsWith('/accounts/' + account) && r.request().method() === 'PATCH' && r.ok(),
  );
  await offer.click();
  await saved;
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('goal-funded')).toContainText(/1\s?800/);
  await expect(page.getByTestId('goal-share')).toHaveCount(2);
  await page.goto('/accounts/' + account);
  await expect(page.getByTestId('account-goals').getByRole('link')).toHaveText([
    'Резерв',
    'Поездка',
  ]);
  await page.goto('/goals');
  const order = page.getByTestId('goal-priority');
  await order.locator('summary').click();
  await order.getByRole('button', { name: /Поездка/ }).click();
  await expect(order.getByRole('listitem').first()).toContainText('Поездка');
  await expect(order.getByRole('listitem').first()).toBeFocused();
  await expect(page.getByTestId('goal-card-' + second)).toContainText('Приоритет № 1');
  await page.goto('/goals/' + second);
  await expect(page.getByTestId('goal-funded')).toContainText(/3\s?000/);
  await page.goto('/goals/' + goal);
  await expect(page.getByTestId('goal-funded')).toContainText(/(^|\s)0[,.]00/);
});

test('updates a live goal as the plan grows and never falls back to a deleted source', async ({
  page,
  person,
}) => {
  const since = { currency: 'USD', activeFrom: '2020-01-01' };
  const budget = await made(person, '/budgets', {
    ...since,
    name: 'Продукты',
    monthlyLimit: '500',
  });
  const source = await made(person, '/income-sources', {
    ...since,
    name: 'Работа',
    grossAmount: '2000',
    taxRate: '0.2',
    payDays: [10],
  });
  const separate = await made(person, '/income-sources', {
    ...since,
    name: 'Отдельный',
    grossAmount: '500',
    taxRate: '0',
    payDays: [5],
    separate: true,
  });
  expect(separate).toBeTruthy();
  const { goal } = await saving(person, null, 'Резерв');
  await enter(page, person);
  const mode = page.getByTestId('goal-mode').locator('select');
  await page.goto('/goals/' + goal + '/edit');
  await mode.selectOption('expenses');
  await page.getByTestId('goal-months').locator('input').fill('4');
  await expect(page.getByTestId('goal-form-result')).toContainText(/2\s?000/);
  await page.getByRole('button', { name: 'Сохранить', exact: true }).click();
  await expect(page.getByTestId('goal-verdict')).toContainText('достигнута');
  await page.goto('/plan/budgets/' + budget + '/edit');
  await page.getByTestId('budget-limit').locator('input').fill('1000');
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(new RegExp('/plan/budgets/' + budget + '$'));
  await page.goto('/goals/' + goal);
  await expect(page.getByTestId('goal-of')).toContainText(/4\s?000/);
  await expect(page.getByTestId('goal-verdict')).not.toContainText('достигнута');
  await page.goto('/goals/' + goal + '/edit');
  await mode.selectOption('income');
  await page.getByTestId('goal-source').locator('select').selectOption(source);
  await expect(
    page.getByTestId('goal-source').locator('option[value="' + separate + '"]'),
  ).toHaveCount(0);
  await page.getByTestId('goal-percent').locator('input').fill('25');
  await expect(page.getByTestId('goal-form-result')).toContainText(/4\s?800/);
  await page.getByRole('button', { name: 'Сохранить', exact: true }).click();
  await expect(page.getByTestId('goal-basis-rule')).toContainText('Работа');
  await page.goto('/plan/income/' + source);
  await page.getByTestId('source-delete').click();
  await page.getByTestId('source-delete-confirm').click();
  await expect(page).not.toHaveURL(new RegExp(source));
  await page.goto('/goals/' + goal);
  await expect(page.getByTestId('goal-unavailable')).toContainText('Источник дохода');
  await expect(page.getByTestId('goal-of')).toHaveCount(0);
  await page.goto('/goals/' + goal + '/edit');
  await page.getByTestId('goal-name').getByRole('textbox').fill('Новый резерв');
  await page.getByRole('button', { name: 'Сохранить', exact: true }).click();
  await expect(page).toHaveURL(new RegExp('/goals/' + goal + '$'));
  const all = await (await person.api('GET', '/goals')).json();
  expect(all.find((g: Made) => g.id === goal)).toMatchObject({
    name: 'Новый резерв',
    targetRule: { kind: 'income', sourceId: source },
  });
});

test('an offline link cannot erase a newer claim on the same account', async ({
  page,
  person,
  whileOffline,
}) => {
  const { goal, account } = await saving(person, null, 'Резерв');
  const second = await made(person, '/goals', {
    name: 'Поездка',
    currency: 'USD',
    targetAmount: '4000',
  });
  const third = await made(person, '/goals', {
    name: 'Учёба',
    currency: 'USD',
    targetAmount: '1000',
  });
  await enter(page, person);
  await page.goto('/goals/' + second);
  await page.getByTestId('goal-link-open').click();
  const offer = page.getByTestId('link-account-' + account);
  await expect(offer).toContainText('Резерв');
  await whileOffline(async () => {
    await offer.click();
    await expect(offer).toHaveAttribute('aria-pressed', 'true');
    await page.keyboard.press('Escape');
    await person.api('PATCH', '/accounts/' + account, { goalIds: [goal, third].sort() });
  });
  await page.getByTestId('unsaved-notice').click({ timeout: 20000 });
  await expect(page.getByTestId('changed-now')).toContainText('Учёба');
  await expect(page.getByTestId('changed-mine')).toContainText('Поездка');
  await page.locator('[data-testid^="unsaved-dismiss-"]').click();
  const [held] = await (await person.api('GET', '/accounts')).json();
  expect(held.goalIds).toEqual([goal, third].sort());
});

test('two tabs editing a target keep the formula together with the amount', async ({
  page,
  person,
  otherTab,
}) => {
  const { goal } = await saving(person, null, 'Резерв');
  await made(person, '/budgets', {
    currency: 'USD',
    activeFrom: '2020-01-01',
    name: 'Питание',
    monthlyLimit: '500',
  });
  await enter(page, person);
  const path = '/goals/' + goal + '/edit';
  await page.goto(path);
  await page.getByTestId('goal-target').locator('input').fill('3200');
  const other = await otherTab(path);
  await other.getByTestId('goal-mode').locator('select').selectOption('expenses');
  await expect(other.getByTestId('goal-form-result')).toContainText(/1\s?500/);
  await other.getByRole('button', { name: 'Сохранить', exact: true }).click();
  await expect(other.getByTestId('goal-basis-rule')).toBeVisible();
  await page.bringToFront();
  await page.getByRole('button', { name: 'Сохранить', exact: true }).click();
  await expect(
    page.getByTestId('changed-now').filter({ hasText: 'Траты и бюджеты' }),
  ).toBeVisible();
  const [kept] = await (await person.api('GET', '/goals')).json();
  expect(kept.targetRule).toEqual({ kind: 'expenses', months: 3 });
});
