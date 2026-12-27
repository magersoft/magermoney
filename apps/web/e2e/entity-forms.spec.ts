import type { Page } from '@playwright/test';
import { expect, test } from './fixtures/local';

/**
 * The forms every entity is written on (TASK-132), in Chromium and WebKit: the
 * whole way from the keyboard — an empty press, putting it right, saving,
 * changing it, leaving without a word — and what a small phone with text twice
 * as large makes of them.
 */

const field = (page: Page, id: string) => page.locator(`[data-testid="${id}"] input`);

/** What a person types into each form, in the order the Tab key meets it. */
const forms = [
  {
    list: '/accounts',
    create: '/accounts/new',
    name: 'form-name',
    missing: 3,
    async fill(page: Page) {
      await page.keyboard.type('Alpha');
      await page.keyboard.press('Tab');
      await page.keyboard.type('Bank');
      await page.getByTestId('country-trigger').focus();
      await page.keyboard.press('Enter');
      await page.keyboard.type('Португ');
      await expect(page.getByRole('option', { name: 'Португалия' })).toBeVisible();
      await page.keyboard.press('ArrowDown');
      await page.keyboard.press('Enter');
      await expect(page.getByTestId('country-value')).toHaveText('Португалия');
    },
  },
  {
    list: '/income-sources',
    create: '/plan/income/new',
    name: 'source-name',
    missing: 1,
    fill: (page: Page) => page.keyboard.type('Alpha'),
  },
  {
    list: '/expenses',
    create: '/plan/expenses/new',
    name: 'expense-name',
    missing: 3,
    async fill(page: Page) {
      await page.keyboard.type('Alpha');
      await page.keyboard.press('Tab');
      await page.keyboard.type('12,5');
      await field(page, 'expense-category').focus();
      await page.keyboard.type('Home');
    },
  },
  {
    list: '/goals',
    create: '/goals/new',
    name: 'goal-name',
    missing: 2,
    async fill(page: Page) {
      await page.keyboard.type('Alpha');
      await page.keyboard.press('Tab');
      await page.keyboard.type('12,5');
    },
  },
  {
    list: '/assets',
    create: '/assets/new',
    name: 'asset-name',
    missing: 1,
    fill: (page: Page) => page.keyboard.type('Alpha'),
  },
];
/** Where a record is changed: only the plan's have a prefix the API does not. */
const editOf = (list: string, id: string) =>
  `${{ '/income-sources': '/plan/income', '/expenses': '/plan/expenses', '/budgets': '/plan/budgets' }[list] ?? list}/${id}/edit`;

for (const { list, create, name, missing, fill } of forms) {
  test(`${create} is filled, refused, saved and changed from the keyboard`, async ({
    page,
    person,
  }) => {
    const rows = async (): Promise<{ id: string; name: string }[]> =>
      (await person.api('GET', list)).json();
    let writes = 0;
    page.on('request', (r) => {
      if (['POST', 'PATCH'].includes(r.method()) && new URL(r.url()).pathname.startsWith(list))
        writes += 1;
    });
    await page.goto('/sign-in');
    await person.openSession(page);

    await page.goto(create);
    const wrong = page.locator('[aria-invalid="true"]');
    await expect(field(page, name)).toBeVisible();
    await expect(wrong).toHaveCount(0);
    // An empty press marks everything at once and starts at the first; nothing is sent.
    await page.getByTestId('form-submit').focus();
    await page.keyboard.press('Enter');
    await expect(wrong).toHaveCount(missing);
    await expect(field(page, name)).toBeFocused();
    expect(writes).toBe(0);
    // The field that has the cursor shows it.
    expect(
      await page
        .getByTestId(name)
        .evaluate((el) => [getComputedStyle(el).outlineStyle, getComputedStyle(el).outlineWidth]),
    ).toEqual(['solid', '2px']);

    await fill(page);
    await expect(wrong).toHaveCount(0);
    await page.getByTestId('form-submit').focus();
    await page.keyboard.press('Enter');
    await expect.poll(async () => (await rows()).map((r) => r.name)).toEqual(['Alpha']);
    await expect(page).not.toHaveURL(/\/new$/);

    const { id } = (await rows())[0]!;
    // Leaving writes nothing, whatever was typed.
    const sent = writes;
    await page.goto(editOf(list, id));
    await field(page, name).fill('Beta');
    await page.goBack();
    await expect(field(page, name)).toHaveCount(0);
    expect(writes).toBe(sent);

    await page.goto(editOf(list, id));
    await expect(field(page, name)).toHaveValue('Alpha');
    await field(page, name).fill('Gamma');
    // Enter in a field is the same press.
    await page.keyboard.press('Enter');
    await expect.poll(async () => (await rows()).map((r) => r.name)).toEqual(['Gamma']);
  });
}

test('a budget opened by its address refuses an empty limit and saves the new one', async ({
  page,
  person,
}) => {
  const activeFrom = new Date().toISOString().slice(0, 10);
  const { id } = await (
    await person.api('POST', '/budgets', {
      name: 'Alpha',
      monthlyLimit: '100',
      currency: 'EUR',
      activeFrom,
      activeTo: null,
    })
  ).json();
  await page.goto('/sign-in');
  await person.openSession(page);
  await page.goto(editOf('/budgets', id));
  const limit = field(page, 'budget-limit');
  await limit.fill('');
  await page.keyboard.press('Enter');
  await expect(limit).toHaveAttribute('aria-invalid', 'true');
  await expect(limit).toBeFocused();
  await page.keyboard.type('150');
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(/tab=budgets/);
  const [row] = await (await person.api('GET', '/budgets')).json();
  expect(Number(row.monthlyLimit)).toBe(150);
});

test('every form fits a small phone with text twice as large', async ({ page, person }) => {
  const account = await person.createAccount('Large text account');
  await page.setViewportSize({ width: 320, height: 568 });
  // Before the first paint: a size changed later is still on its way when it is measured.
  await page.addInitScript(() =>
    document.addEventListener('DOMContentLoaded', () => {
      document.documentElement.style.fontSize = '200%';
    }),
  );
  await page.goto('/sign-in');
  await person.openSession(page);
  const paths = [
    ...forms.map((f) => f.create),
    '/plan/budgets/new',
    `/accounts/${account.id}/edit`,
  ];
  for (const path of paths) {
    await page.goto(path);
    const label = page.locator('main [data-slot="field-row-label"]');
    await expect(label.first()).toBeVisible();
    await page.evaluate(() => document.fonts.ready);
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth - innerWidth),
      path,
    ).toBeLessThanOrEqual(0);
    // Nothing a person has to read is cut off or runs into its neighbour: no field, no label,
    // and no day of the month is wider than its own box.
    const cut = await page
      .locator('main [data-field-shell], main form label, main form button[data-testid^="day-"]')
      .evaluateAll((all) => all.filter((el) => el.scrollWidth > el.clientWidth + 1).length);
    expect(cut, path).toBe(0);
    const last = page.getByTestId(path === '/plan/budgets/new' ? 'budget-next' : 'form-submit');
    await last.scrollIntoViewIfNeeded();
    await expect(last).toBeInViewport({ ratio: 1 });
  }
});
