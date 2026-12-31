import type { Locator, Page } from '@playwright/test';
import { expect, test, type Person } from './fixtures/local';
import { figureFaults, type FigureFault } from './support/figure-faults';
import { pageStands, textWithReducedMotion } from './support/phone-keyboard';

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
      isEssential: name !== 'Музыка',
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
  await page.evaluate(() => document.fonts.ready);
  const captions = rows(page).locator('[data-slot="transaction-row-category"]');
  await expect(captions).toHaveCount(5);
  await expect(captions.filter({ hasText: 'обязательный' })).toHaveCount(0);
  await expect(page.getByText('из них обязательные')).toHaveCount(0);
  expect(
    await captions.evaluateAll((all) =>
      all.every(
        (el) =>
          el.clientHeight > 0 &&
          el.clientHeight <= parseFloat(getComputedStyle(el).lineHeight) + 1 &&
          el.scrollWidth <= el.clientWidth + 1,
      ),
    ),
  ).toBe(true);
  const pill = await page.locator('nav').last().boundingBox();
  const second = await rows(page).nth(1).boundingBox();
  expect(second!.y + second!.height).toBeLessThanOrEqual(pill!.y);

  const housing = page
    .getByRole('button', { name: /^Жильё/ })
    .filter({ has: page.locator('[data-slot="amount-lockup"]') });
  await housing.focus();
  await page.keyboard.press('Space');
  await expect(housing).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByTestId('expenses-centre')).toContainText('Жильё');
  await expect(rows(page)).toHaveCount(5);
  await page.getByTestId('expenses-fold-all').click();
  await expect(rows(page)).toHaveCount(0);
  await page.getByTestId('expenses-fold-all').click();
  await expect(rows(page)).toHaveCount(5);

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
        '[data-slot="transaction-row-title"], [data-slot="transaction-row-category"], [data-slot="row-group-title"], [data-testid^="budget-row-"] :not(.sr-only)',
      );
      await expect(
        page.locator('[data-slot="transaction-row"], [data-testid^="budget-row-"]'),
      ).toHaveCount(rowsOf);
      await page.evaluate(() => document.fonts.ready);
      expect(
        await lines.evaluateAll((all) =>
          all
            /* What stands inside a line has no width of its own. */
            .filter((one) => one.clientWidth > 0 && one.scrollWidth > one.clientWidth + 1)
            .map((one) => one.textContent),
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
      panel
        .locator('a[href$="/new"], button:not([data-testid=categories])')
        .filter({ visible: true }),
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
  await page.getByTestId('income-link').click();
  await expect(page.getByTestId('income-total')).toContainText('840');
  await expect(page.getByTestId('year-income')).toContainText(/Мой доход.*610.*Студия.*230/);
  const sizes = await page
    .getByTestId('income-history')
    .locator('[data-testid=income-total] [data-amount], dd [data-amount]')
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

async function openExpenses(page: Page, person: Person) {
  await page.goto('/sign-in');
  await person.openSession(page);
  await page.goto('/plan?tab=expenses');
  await expect(page.getByTestId('expenses-blocks')).toBeVisible();
}

test('creates only on request, renames, sets an icon, reorders and deletes only an empty category', async ({
  page,
  person,
}) => {
  await fill(person);
  await openExpenses(page, person);
  const categories = async () =>
    (await (await person.api('GET', '/expense-categories')).json()) as {
      name: string;
      id: string;
      icon: string | null;
      sortOrder: number;
    }[];
  await page.getByTestId('categories').click();
  await page.getByRole('button', { name: 'Прочее', exact: true }).click();
  expect(await categories()).toHaveLength(4);
  await page.getByTestId('category-save').click();
  const edit = page
    .getByTestId('category-manager')
    .locator('[data-testid^="category-edit-"]')
    .filter({ hasText: 'Прочее' });
  await expect(edit).toBeFocused();
  await edit.click();
  // Create and edit share the input. Wait for the chosen category to own it.
  const name = page.getByTestId('category-name').locator('input');
  await expect(name).toHaveValue('Прочее');
  await expect(name).toBeFocused();
  await name.fill('Подарки');
  await page.getByTestId('category-icon').locator('select').selectOption('🎧');
  await page.getByTestId('category-save').click();
  await expect
    .poll(async () => (await categories()).find((c) => c.name === 'Подарки')?.icon)
    .toBe('🎧');
  await page.getByRole('button', { name: 'Ниже Жильё' }).click();
  await page.getByTestId('category-order').click();
  await expect.poll(async () => (await categories())[1]?.name).toBe('Жильё');
  await page.reload();
  await page.getByTestId('categories').click();
  const named = async (name: string) =>
    page
      .getByTestId('category-edit-' + (await categories()).find((c) => c.name === name)!.id)
      .click();
  await named('Жильё');
  await expect(page.getByTestId('category-delete')).toHaveCount(0);
  await page.getByTestId('category-manager').getByRole('button', { name: 'Отмена' }).click();
  await named('Подарки');
  await page.getByTestId('category-delete').click();
  await page.getByTestId('category-delete-confirm').click();
  await expect.poll(async () => (await categories()).length).toBe(4);
});

test('a preset creates one category on save or move and leaves old flags alone', async ({
  page,
  person,
}) => {
  const create = async (name: string, amount: string, isEssential: boolean) =>
    (
      await person.api('POST', '/expenses', {
        name,
        amount,
        currency: 'EUR',
        period: 'monthly',
        activeFrom: '2026-01-01',
        categoryName: 'Прочее',
        isEssential,
      })
    ).json();
  const old = await create('Телефон', '10', true);
  const next = await create('Журнал', '20', false);
  await create('Офис', '300', false);
  const categories = async () =>
    (await (await person.api('GET', '/expense-categories')).json()) as {
      id: string;
      name: string;
    }[];
  await openExpenses(page, person);
  await page.getByTestId('expense-row-' + old.id).click();
  await expect(page.getByTestId('expense-essential')).toHaveCount(0);
  await page.getByRole('button', { name: 'Обязательные', exact: true }).click();
  expect(await categories()).toHaveLength(1);
  await page.getByTestId('form-submit').click();
  const first = page.locator('[data-testid^="expenses-share-"]').first();
  await expect(first).toContainText('Обязательные');
  const essential = (await categories()).find((c) => c.name === 'Обязательные')!;
  await page.getByTestId('expenses-select').click();
  await page
    .getByTestId('expense-row-' + next.id)
    .getByRole('checkbox')
    .check();
  const picker = page.getByTestId('move-target').locator('select');
  await expect(picker.locator('option')).toHaveText([
    'Выбрать',
    'Обязательные',
    'Прочее',
    'Подписки',
    'Новая категория',
  ]);
  await picker.selectOption({ label: 'Подписки' });
  await expect(page.getByTestId('move-name')).toHaveCount(0);
  expect(await categories()).toHaveLength(2);
  await page.getByTestId('move-submit').click();
  await expect(page.getByTestId('move-undo')).toBeVisible();
  const after = await categories();
  expect(after).toHaveLength(3);
  const subs = after.find((c) => c.name === 'Подписки')!;
  expect(await (await person.api('GET', '/expenses')).json()).toEqual(
    expect.arrayContaining([
      expect.objectContaining({ id: old.id, isEssential: true, categoryId: essential.id }),
      expect.objectContaining({ id: next.id, isEssential: false, categoryId: subs.id }),
      expect.objectContaining({ name: 'Офис', categoryId: old.categoryId }),
    ]),
  );
  await page.getByTestId('move-undo').click();
  await expect(page.getByTestId('move-panel')).toHaveCount(0);
  await page.getByTestId('expenses-select').click();
  await page
    .getByTestId('expense-row-' + next.id)
    .getByRole('checkbox')
    .check();
  await picker.selectOption('new');
  await page.getByTestId('move-name').locator('input').fill(' пОдПиСкИ ');
  await page.getByTestId('move-submit').click();
  await expect(page.getByTestId('move-undo')).toBeVisible();
  expect(await categories()).toEqual(after);
  expect(await (await person.api('GET', '/expenses')).json()).toContainEqual(
    expect.objectContaining({ id: next.id, categoryId: subs.id }),
  );
});

test('moves a selection to a new category and undoes it across two originals, offline is read-only', async ({
  page,
  person,
  context,
}) => {
  await fill(person);
  await openExpenses(page, person);
  const read = async () =>
    (await (await person.api('GET', '/expenses')).json()) as {
      name: string;
      id: string;
      categoryId: string;
    }[];
  const before = await read();
  const ids = before.filter((e) => ['Аренда квартиры', 'Музыка'].includes(e.name)).map((e) => e.id);
  expect(ids).toHaveLength(2);
  await page.getByTestId('expenses-select').click();
  for (const id of ids)
    await page
      .getByTestId('expense-row-' + id)
      .getByRole('checkbox')
      .check();
  await page.getByTestId('move-target').locator('select').selectOption('new');
  await page.getByTestId('move-name').locator('input').fill('Вместе');
  const button = page.getByTestId('move-submit');
  await expect(button).toBeEnabled();
  const panel = page.getByTestId('move-panel');
  const box = (await panel.boundingBox())!;
  expect(box.y + box.height).toBeLessThan((await page.getByTestId('nav-pill').boundingBox())!.y);
  await page.evaluate(() => window.scrollTo(0, 0));
  await expect(panel).toBeInViewport({ ratio: 1 });
  expect((await panel.boundingBox())!.y).toBeCloseTo(box.y, 0);
  await context.setOffline(true);
  await expect(button).toBeDisabled();
  await expect(page.getByTestId('move-panel')).toContainText('подключитесь');
  await context.setOffline(false);
  await button.click();
  await expect(page.getByTestId('move-undo')).toBeVisible();
  const moved = (await read()).filter((e) => ids.includes(e.id));
  expect(new Set(moved.map((e) => e.categoryId)).size).toBe(1);
  await expect(page.getByTestId('expenses-share-' + moved[0]!.categoryId)).toContainText('Вместе');
  await page.getByTestId('move-undo').click();
  await expect(page.getByTestId('move-panel')).toHaveCount(0);
  expect((await read()).map((e) => e.categoryId)).toEqual(before.map((e) => e.categoryId));
});

test('a stale move in a second tab cannot overwrite another move or move half the selection', async ({
  page,
  person,
  context,
}) => {
  await fill(person);
  await openExpenses(page, person);
  const other = await context.newPage();
  await other.goto('/plan?tab=expenses');
  const read = async () =>
    (await (await person.api('GET', '/expenses')).json()) as { id: string; categoryId: string }[];
  const original = await read();
  for (const tab of [other, page]) {
    await tab.getByTestId('expenses-select').click();
    for (const e of original.slice(0, tab === other ? 2 : 1))
      await tab
        .getByTestId('expense-row-' + e.id)
        .getByRole('checkbox')
        .check();
    await tab.getByTestId('move-target').locator('select').selectOption('new');
    await tab
      .getByTestId('move-name')
      .locator('input')
      .fill(tab === other ? 'Вторая' : 'Первая');
  }
  await page.getByTestId('move-submit').click();
  await expect(page.getByTestId('move-undo')).toBeVisible();
  await other.getByTestId('move-submit').click();
  await expect(other.getByTestId('move-panel')).toContainText('Выберите расходы заново');
  const result = await read();
  expect(result[0]!.categoryId).not.toBe(original[0]!.categoryId);
  expect(result[1]!.categoryId).toBe(original[1]!.categoryId);
  await other.close();
});

test('the ring reaches even the smallest category and opens its folded block in reduced motion', async ({
  page,
  person,
}) => {
  await fill(person);
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await openExpenses(page, person);
  const arcs = page.locator('[data-segment-id]');
  await expect(arcs).toHaveCount(4);
  await expect(page.getByTestId('expenses-centre')).toContainText('Всего расходов');
  await expect(page.getByTestId('expenses-blocks')).not.toContainText('Plan food');
  await expect(page.getByTestId('plan-remainder-caption')).toContainText('Расходы и бюджеты');
  await expect(page.getByTestId('plan-remainder-caption')).not.toHaveClass(/sr-only/);
  const lengths = await arcs.evaluateAll((items) =>
    items.map((el) => parseFloat(el.getAttribute('stroke-dasharray')!)),
  );
  expect(Math.min(...lengths)).toBeGreaterThan(0);
  expect(Math.min(...lengths)).toBeLessThan(3);
  await page.getByTestId('expenses-fold-all').click();
  await expect(rows(page)).toHaveCount(0);
  const box = (await page.getByTestId('expenses-ring').boundingBox())!;
  await page.mouse.click(box.x + box.width * 0.92, box.y + box.height * 0.5);
  await expect(page.getByTestId('expenses-centre')).toContainText('Жильё');
  await expect(rows(page)).toHaveCount(2);
  await page.locator('[data-testid^="expenses-share-"]').filter({ hasText: 'Подписки' }).click();
  await expect(page.getByTestId('expenses-centre')).toContainText('Подписки');
  await expect(rows(page).filter({ hasText: 'Музыка' })).toHaveCount(1);
  await expect(arcs.last()).toHaveAttribute('data-active', 'true');
  await page.getByRole('tab', { name: 'Бюджеты' }).click();
  await expect(page.locator('[data-testid^="budget-row-"]')).toContainText('Plan food');
  await page.locator('[data-testid^="budget-row-"]').click();
  await expect(page).toHaveURL(/\/plan\/budgets\/[^/]+$/);
  await expect(page.getByTestId('budget-page')).toBeVisible();
});

test('keyboard focus follows the category editor, save and a move', async ({ page, person }) => {
  await fill(person);
  await openExpenses(page, person);
  await page.getByTestId('categories').click();
  const edit = page.locator('[data-testid^="category-edit-"]').filter({ hasText: 'Жильё' });
  await edit.press('Enter');
  const field = page.getByTestId('category-name').locator('input');
  await expect(field).toBeFocused();
  await expect(page.getByTestId('category-manager')).toContainText('Сначала перенесите');
  await field.fill('Жильё и свет');
  await page.getByTestId('category-save').press('Enter');
  await expect(edit).toHaveAccessibleName('Изменить категорию «Жильё и свет»');
  await expect(edit).toBeFocused();
  await page.getByTestId('categories').click();
  await page.getByTestId('expenses-select').click();
  await page.getByRole('checkbox', { name: /Музыка/ }).check();
  await page.getByTestId('move-target').locator('select').selectOption({ label: 'Жильё и свет' });
  await page.getByTestId('move-submit').press('Enter');
  await expect(page.getByTestId('move-undo')).toBeFocused();
  await page.getByTestId('move-undo').press('Enter');
  await expect(page.getByTestId('expenses-select')).toBeFocused();
});

test('a refused undo explains the later edit and cannot be submitted again', async ({
  page,
  person,
}) => {
  await fill(person);
  await openExpenses(page, person);
  const read = async () =>
    (
      (await (await person.api('GET', '/expenses')).json()) as {
        id: string;
        name: string;
        categoryId: string;
      }[]
    ).find((e) => e.name === 'Музыка')!;
  const before = await read();
  await page.getByTestId('expenses-select').click();
  await page.getByRole('checkbox', { name: /Музыка/ }).check();
  await page.getByTestId('move-target').locator('select').selectOption({ label: 'Жильё' });
  await page.getByTestId('move-submit').click();
  await expect(page.getByTestId('move-undo')).toBeVisible();
  const after = await read();
  expect(after.categoryId).not.toBe(before.categoryId);
  await person.api('PATCH', '/expenses/' + before.id, { amount: '19.99' });
  await page.getByTestId('move-undo').click();
  await expect(page.getByTestId('move-panel')).toContainText('После переноса');
  await expect(page.getByTestId('move-undo')).toHaveCount(0);
  expect((await read()).categoryId).toBe(after.categoryId);
  await page.getByTestId('move-done').click();
  await expect(page.getByTestId('move-panel')).toHaveCount(0);
});

test('move stays within the panel with large type on a small phone', async ({ page, person }) => {
  await fill(person);
  await page.setViewportSize({ width: 320, height: 700 });
  await openExpenses(page, person);
  await page.evaluate(() => (document.documentElement.style.fontSize = '200%'));
  await page.getByTestId('expenses-select').click();
  await page.getByRole('checkbox', { name: /Музыка/ }).press('Space');
  await page.getByTestId('move-target').locator('select').selectOption('new');
  await pageStands(page);
  const panel = page.getByTestId('move-panel');
  const submit = page.getByTestId('move-submit');
  // Over the rows it would leave none of them whole, so it stands before them.
  await expect(panel).toHaveCSS('position', 'static');
  await panel.evaluate((el) => el.scrollIntoView({ block: 'center' }));
  await expect(submit).toBeInViewport({ ratio: 0.99 });
  expect(await panel.evaluate((el) => el.scrollWidth - el.clientWidth)).toBe(0);
  expect((await submit.boundingBox())!.y + (await submit.boundingBox())!.height).toBeLessThan(
    (await page.getByTestId('nav-pill').boundingBox())!.y,
  );
});

/** What the bar, the panel and the row leave of each other. */
const around = (page: Page) =>
  page.evaluate(() => {
    const box = (at: string) => document.querySelector(at)!.getBoundingClientRect();
    const panel = box('[data-testid="move-panel"]');
    const nav = [...document.querySelectorAll('header a, [data-testid="nav-pill"] a')].filter(
      (el) => el.getClientRects().length > 0,
    );
    return {
      held: getComputedStyle(document.querySelector('[data-testid="move-panel"]')!).position,
      top: panel.top - box('header').bottom,
      covered: nav.filter((el) => {
        const { left, top, width, height } = el.getBoundingClientRect();
        return !el.contains(document.elementFromPoint(left + width / 2, top + height / 2));
      }).length,
      nav: nav.length,
    };
  });

for (const [width, height] of [
  [844, 390],
  [844, 414],
  [768, 320],
] as const)
  test(`at ${width}×${height} with large text the panel of a move leaves the rows and the way out`, async ({
    page,
    person,
  }) => {
    await fill(person);
    await page.setViewportSize({ width, height });
    await openExpenses(page, person);
    await textWithReducedMotion(page, '200%');
    await page.getByTestId('expenses-select').click();
    const panel = page.getByTestId('move-panel');
    await expect(panel).toBeVisible();
    await pageStands(page);
    const row = page.locator('[data-testid^="expense-row-"]').filter({ hasText: 'Музыка' });
    /* In the middle of what is seen: Playwright's own scrolling is content with an edge. */
    await row.evaluate((el) => el.scrollIntoView({ block: 'center' }));
    const seen = () =>
      row.evaluate((el) => {
        const { left, top, bottom, width } = el.getBoundingClientRect();
        return [top + 2, (top + bottom) / 2, bottom - 2].every((y) =>
          el.contains(document.elementFromPoint(left + width / 2, y)),
        );
      });
    await expect.poll(seen).toBe(true);
    const box = (await row.getByRole('checkbox').boundingBox())!;
    await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
    await expect(row.getByRole('checkbox')).toBeChecked();
    expect(await around(page)).toMatchObject({ covered: 0 });
    expect((await around(page)).nav).toBeGreaterThanOrEqual(5);
    // The panel is where the list begins, and a new category moves it nowhere.
    await page.getByTestId('move-target').locator('select').selectOption('new');
    await page.getByTestId('move-name').locator('input').fill('Вместе');
    expect(await around(page)).toMatchObject({ covered: 0, held: 'static' });
    await page.getByTestId('move-submit').click();
    await expect(page.getByTestId('move-undo')).toBeFocused();
    await expect(page.getByTestId('move-undo')).toBeInViewport({ ratio: 1 });
    expect(await around(page)).toMatchObject({ covered: 0 });
  });

test('on a phone held upright the panel of a move stays in sight over the pill', async ({
  page,
  person,
}) => {
  await fill(person);
  for (const [width, height, text] of [
    [390, 844, '100%'],
    [320, 568, '100%'],
    [390, 844, '200%'],
  ] as const) {
    await page.setViewportSize({ width, height });
    await openExpenses(page, person);
    await page.evaluate((size) => (document.documentElement.style.fontSize = size), text);
    await page.getByTestId('expenses-select').click();
    for (const target of ['', 'new']) {
      if (target) await page.getByTestId('move-target').locator('select').selectOption(target);
      await pageStands(page);
      for (const y of [0, 99_999]) {
        await page.evaluate((y) => window.scrollTo(0, y), y);
        const at = await around(page);
        expect(at).toMatchObject({ held: 'fixed', covered: 0 });
        expect(at.top).toBeGreaterThan(60);
        await expect(page.getByTestId('move-panel')).toBeInViewport({ ratio: 1 });
      }
    }
  }
});

test.describe('partial category order', () => {
  test.use({ serviceWorkers: 'block' });
  test('says some positions have already changed when one request fails', async ({
    page,
    person,
  }) => {
    await fill(person);
    await openExpenses(page, person);
    let refused = false;
    await page.route('**/expense-categories/*', async (route) => {
      if (refused || route.request().method() !== 'PATCH') return route.continue();
      refused = true;
      await route.fulfill({ status: 500, json: { code: 'internal_error' } });
    });
    await page.getByTestId('categories').click();
    await page.getByRole('button', { name: 'Ниже Жильё' }).click();
    await page.getByTestId('category-order').click();
    await expect(page.getByTestId('category-manager')).toContainText('Порядок сохранился частично');
    const fixed = async () =>
      (
        (await (await person.api('GET', '/expense-categories')).json()) as { sortOrder: number }[]
      ).filter((c) => c.sortOrder >= 1000000).length;
    expect(await fixed()).toBe(3);
    await page.getByTestId('category-order').click();
    await expect.poll(fixed).toBe(4);
  });
});

test('a preset created elsewhere stays selected for the next press', async ({ page, person }) => {
  await fill(person);
  await openExpenses(page, person);
  await page.getByTestId('expenses-select').click();
  await page.getByRole('checkbox', { name: /Музыка/ }).check();
  const picker = page.getByTestId('move-target').locator('select');
  await picker.selectOption({ label: 'Обязательные' });
  const made = await person.api('POST', '/expense-categories', { name: 'оБЯЗАТЕЛЬНЫЕ' });
  const { id } = await made.json();
  const submit = page.getByTestId('move-submit');
  const response = () =>
    page.waitForResponse(
      (r) => r.url().endsWith('/expenses/move') && r.request().method() === 'POST',
    );
  const first = response();
  await submit.click();
  expect((await first).status()).toBe(409);
  await expect(picker).toHaveValue(id);
  await expect(submit).toBeEnabled();
  const second = response();
  await submit.click();
  expect((await second).ok()).toBe(true);
  await expect(page.getByTestId('move-undo')).toBeVisible();
  expect(await (await person.api('GET', '/expenses')).json()).toContainEqual(
    expect.objectContaining({ name: 'Музыка', categoryId: id }),
  );
});

test('a budget alone leaves expenses empty and keeps the combined plan visible', async ({
  page,
  person,
}) => {
  const since = { currency: 'USD', activeFrom: '2024-01-01' };
  await person.api('PATCH', '/me', { defaultCurrency: 'USD', reportingCurrencies: ['USD'] });
  await person.api('POST', '/income-sources', { ...since, name: 'Studio', grossAmount: '840' });
  await person.api('POST', '/budgets', { ...since, name: 'Books', monthlyLimit: '130' });
  await page.goto('/sign-in');
  await person.openSession(page);
  await page.goto('/plan?tab=expenses');
  await expect(page.getByTestId('expenses-empty')).toContainText('«Бюджеты»');
  await expect(page.getByTestId('expenses-add')).toBeVisible();
  await expect(page.getByTestId('expenses-ring')).toHaveCount(0);
  await expect(page.getByTestId('plan-remainder-caption')).toContainText(
    /Расходы и бюджеты.*130,00.*840,00/,
  );
  await expect(page.getByTestId('plan-remainder-rule')).toContainText('710,00');
  await page.getByRole('tab', { name: 'Бюджеты' }).click();
  await expect(page.locator('[data-testid^="budget-row-"]')).toContainText('Books');
});

for (const locale of ['ru', 'en'] as const) {
  test(`an annual charge reads by the month and opens in full at 320px with large text (${locale})`, async ({
    page,
    person,
  }) => {
    const ru = locale === 'ru';
    const monthly = ru ? /14,37.*в месяц/ : /14\.37.*per month/;
    await person.api('PATCH', '/me', {
      locale,
      defaultCurrency: 'EUR',
      reportingCurrencies: ['EUR'],
    });
    const { id } = await (
      await person.api('POST', '/expenses', {
        name: 'Domain',
        categoryName: 'Internet',
        amount: '172.43',
        period: 'yearly',
        currency: 'EUR',
        activeFrom: '2025-01-01',
        isEssential: false,
      })
    ).json();
    await page.setViewportSize({ width: 320, height: 780 });
    await page.goto('/sign-in');
    await person.openSession(page);
    await page.goto('/plan?tab=expenses');
    const row = page.getByTestId('expense-row-' + id);
    await expect(row).toBeVisible();
    await textWithReducedMotion(page, '200%');
    await expect(row).toHaveAccessibleName(monthly);
    await expect(row).not.toContainText(/172[,.]43/);
    await row.click();
    const field = page.getByTestId('expense-amount').locator('input');
    await expect(field).toHaveValue(/172[,.]43/);
    await expect(field).toHaveAccessibleDescription(monthly);
    await field.fill('240');
    await expect(field).toHaveAccessibleDescription(ru ? /20,00.*в месяц/ : /20\.00.*per month/);
    expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBe(0);
  });
}

test('expense selection at 1024 keeps every checkbox in reach at double text size', async ({
  page,
  person,
}) => {
  await fill(person);
  await page.setViewportSize({ width: 1024, height: 768 });
  await page.goto('/sign-in');
  await person.openSession(page);
  await page.goto('/plan?tab=expenses');
  await expect(rows(page)).toHaveCount(5);
  const columns = () =>
    page
      .locator('.month-layout')
      .evaluate((el) => getComputedStyle(el).gridTemplateColumns.split(' ').length);
  expect(await columns()).toBe(2);
  await page.addStyleTag({ content: 'html{font-size:200% !important}' });
  await page.getByTestId('expenses-select').click();
  const checks = rows(page).getByRole('checkbox');
  await expect(checks).toHaveCount(5);
  await pageStands(page);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(1024);
  for (const list of [rows(page), checks])
    expect(
      await list.evaluateAll((group) =>
        group.every((el) => {
          const r = el.getBoundingClientRect();
          return (
            r.left >= 0 &&
            r.right <= innerWidth &&
            r.width > 0 &&
            el.scrollWidth <= el.clientWidth + 1
          );
        }),
      ),
    ).toBe(true);
  await checks.first().check();
  await expect(checks.first()).toBeChecked();
});

/** A source of the plan with a tax, and one beside it (ADR 0034). 3480 of 4000 net, and 1000 more. */
async function earn(person: Person) {
  const since = { currency: 'EUR', activeFrom: '2026-01-01' };
  const sources = [
    { ...since, name: 'Зарплата', grossAmount: '4000.00', taxRate: '0.13', payDays: [10] },
    { ...since, name: 'Подработка', grossAmount: '1000.00', separate: true },
  ];
  for (const source of sources) await person.api('POST', '/income-sources', source);
  await person.api('POST', '/budgets', { ...since, name: 'Еда', monthlyLimit: '400.00' });
}
/** Every figure under a place as it is drawn, without the words a screen reader gets. */
const figures = (place: Locator) =>
  place
    .locator('[data-amount] > [aria-hidden]')
    .evaluateAll((all) => all.map((one) => one.textContent.replace(/\s/g, '')));

test('the large sum opens the income over a year, a day and an hour, and nothing else moves', async ({
  page,
  person,
}) => {
  await earn(person);
  await person.createAccount('Счёт');
  await page.goto('/');
  await person.openSession(page);
  await page.goto('/');
  const main = page.locator('main');
  /* The total, the vessel of the plan and the pay day with its net are all on the page. */
  await expect
    .poll(async () => (await figures(main)).filter((one) => /€400,00|\+€3480/.test(one)).length)
    .toBe(3);
  const home = await figures(main);

  await page.locator('nav a[href="/plan"]').filter({ visible: true }).click();
  const toggle = page.getByTestId('income-table-toggle');
  const table = page.getByTestId('income-table');
  const cells = () => figures(table.locator('tbody'));
  await expect(toggle).toHaveAttribute('aria-expanded', 'false');
  await expect(toggle).toHaveAccessibleName(/3.?480.*Год, день, час и до налогов/);
  await expect(page.getByTestId('plan-remainder')).toContainText('остаётся');
  const around = async () => {
    const [all, own] = [await figures(main), await figures(table)];
    return all.join(' ').replace(own.join(' '), '').replace(/\s+/g, ' ');
  };
  const closed = await around();

  await toggle.focus();
  await page.keyboard.press('Enter');
  await expect(toggle).toHaveAttribute('aria-expanded', 'true');
  expect(await cells()).toEqual([
    '+€41760,00',
    '€48000,00',
    '+€3480,00',
    '€4000,00',
    '+€160,62',
    '€184,62',
    '+€20,08',
    '€23,08',
  ]);
  await expect(table.getByRole('row')).toHaveCount(5);
  await expect(table.getByRole('columnheader')).toHaveText(['Период', 'На руки', 'До налогов']);
  await expect(page.getByTestId('income-table-taken')).toContainText('Налог забирает');
  expect(await around()).toBe(closed);

  await page.getByTestId('segment-own').focus();
  await page.keyboard.press('ArrowRight');
  await expect(page.getByTestId('segment-together')).toBeFocused();
  await expect(page.getByRole('radio', { name: 'Вместе' })).toBeChecked();
  await expect
    .poll(cells)
    .toEqual([
      '€53760,00',
      '€60000,00',
      '€4480,00',
      '€5000,00',
      '€206,77',
      '€230,77',
      '€25,85',
      '€28,85',
    ]);
  await expect(page.getByTestId('income-table-outside')).toContainText('вне плана');
  expect(await around()).toBe(closed);

  /* The other currency of the profile: the table is counted again with the sum above it. */
  await page.getByTestId('segment-own').click();
  await page.getByTestId('display-currency').filter({ visible: true }).click();
  await page.getByRole('menuitemradio', { name: 'USD' }).click();
  await expect(page.getByTestId('income-net')).toContainText('$');
  await expect(toggle).toHaveAttribute('aria-expanded', 'true');
  expect((await cells())[2]).toBe((await figures(page.getByTestId('income-net')))[0]);
  expect((await cells())[2]).not.toBe('+$3480,00');
  await page.getByTestId('display-currency').filter({ visible: true }).click();
  await page.getByRole('menuitemradio', { name: 'EUR' }).click();
  await expect.poll(async () => (await cells())[2]).toBe('+€3480,00');

  /* It is gone with the screen, and Home has never heard of it. */
  await page.getByTestId('segment-together').click();
  await page.locator('nav a[href="/"]').filter({ visible: true }).click();
  await expect.poll(() => figures(main)).toEqual(home);
  await page.locator('nav a[href="/plan"]').filter({ visible: true }).click();
  await expect(toggle).toHaveAttribute('aria-expanded', 'false');
  await expect(table).toHaveCount(0);
  await toggle.press('Space');
  await expect(page.getByRole('radio', { name: 'Мой' })).toBeChecked();
  await toggle.press('Space');
  await expect(table).toHaveCount(0);
});

/* A year of the first has eight figures before the kopecks: rubles and yen do get there. The other is
 * near the most a source may have: there the two columns make way for the size of the figures. */
for (const [width, gross] of [
  [320, '1234567.89'],
  [390, '1234567.89'],
  [1280, '1234567.89'],
  [320, '9999999999999.99'],
  [1280, '9999999999999.99'],
] as const)
  test(`every figure of the income's table is whole at ${width} with ${gross}, in both themes and in large text`, async ({
    page,
    person,
  }) => {
    await earn(person);
    const more = { currency: 'EUR', activeFrom: '2026-01-01', name: 'Контракт', payDays: [5] };
    await person.api('POST', '/income-sources', { ...more, grossAmount: gross });
    await page.setViewportSize({ width, height: 844 });
    await page.goto('/');
    await person.openSession(page);
    await page.goto('/plan');
    for (const colorScheme of ['light', 'dark'] as const)
      for (const text of ['100%', '200%']) {
        await page.emulateMedia({ colorScheme });
        await textWithReducedMotion(page, text);
        await expect(page.getByTestId('income-table')).toHaveCount(0);
        const toggle = page.getByTestId('income-table-toggle');
        expect((await toggle.boundingBox())!.height).toBeGreaterThanOrEqual(44);
        await toggle.click();
        for (const who of ['own', 'together']) {
          await page.getByTestId(`segment-${who}`).click();
          await expect(page.getByTestId(`segment-${who}`)).toBeChecked();
          const broken = await page.getByTestId('income-segment').evaluate((segment) => {
            const found: FigureFault[] = [];
            const seen = (amount: Element) =>
              amount.querySelector(':scope > [aria-hidden]')!.textContent;
            const inside = '[data-testid=income-table], [data-testid=income-table-toggle]';
            for (const amount of segment.querySelectorAll('[data-amount]')) {
              const sum = seen(amount);
              const { left, right } = amount.getBoundingClientRect();
              /* What stands under the table too: the total of a group, and what is left of the plan. */
              if (right > innerWidth)
                found.push({ sum, fault: 'past the window', px: right - innerWidth });
              if (!amount.closest(inside)) continue;
              const lines: number[] = [];
              const texts = document.createTreeWalker(amount, NodeFilter.SHOW_TEXT);
              while (texts.nextNode()) {
                if (texts.currentNode.parentElement!.closest('.sr-only')) continue;
                const range = document.createRange();
                range.selectNodeContents(texts.currentNode);
                for (const { width, bottom } of range.getClientRects())
                  if (width) lines.push(bottom);
              }
              /* Kopecks are set small on the same line: the bottoms are close, never a line apart. */
              const size = parseFloat(getComputedStyle(amount).fontSize);
              if (size < 11) found.push({ sum, fault: 'small', px: size });
              const small = amount.querySelector('[data-slot=amount-fraction]');
              if (small && amount.closest('[data-testid=income-table]')) {
                const least = parseFloat(getComputedStyle(small).fontSize);
                if (least < 11 || least > size) found.push({ sum, fault: 'kopecks', px: least });
              }
              const apart = lines.length ? Math.max(...lines) - Math.min(...lines) : 0;
              if (!lines.length || apart > size / 2)
                found.push({ sum, fault: 'in two', px: apart });
              const place = amount.closest('td, p, button')!.getBoundingClientRect();
              const out = Math.max(place.left - left, right - place.right);
              if (out > 1) found.push({ sum, fault: 'outside', px: out });
            }
            for (const word of segment.querySelectorAll(
              '[data-testid=income-table] :is([role=radio], th, td, p)',
            )) {
              const amount = word.querySelector('[data-amount]');
              const px = word.scrollWidth - word.clientWidth;
              if (px > 1) found.push({ sum: amount && seen(amount), fault: 'cut', px });
            }
            return found;
          });
          const where = `${width} ${colorScheme} ${text} ${who}`;
          test.info().annotations.push(...figureFaults(where, broken));
          expect(broken, where).toEqual([]);
          expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBe(
            0,
          );
        }
        await toggle.click();
      }
  });
