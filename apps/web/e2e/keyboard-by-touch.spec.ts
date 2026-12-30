import { DOUBLE_TAP_MS } from './support/double-tap';
import type { Page } from '@playwright/test';
import { expect, test, type Person } from './fixtures/local';
import { withKeyboard } from './support/phone-keyboard';

/**
 * On a phone the keyboard comes from a tap on a field and from nothing else
 * (TASK-179). The keyboard here is made of `visualViewport`, and it comes the way
 * the real one does: the moment a field has the cursor.
 */
const KEYS = 336;
const sheetOf = (page: Page) => page.locator('[data-slot="quick-action-sheet"]');
const nameOf = (page: Page) => page.locator('[data-slot="quick-action-title"]');
const amountOf = (page: Page) => page.locator('[data-slot="quick-action-amount"] input');
const confirmOf = (page: Page) => page.locator('[data-slot="quick-action-confirm"]');

test.use({
  hasTouch: true,
  isMobile: true,
  viewport: { width: 390, height: 844 },
  serviceWorkers: 'block',
});

/** Every field that has had the cursor and every place the sheet has stood in, frame by frame. */
async function watch(page: Page) {
  await page.addInitScript(() => {
    const seen = { taps: 0, fields: [] as string[], places: [] as string[] };
    Object.assign(window, { seen });
    document.addEventListener('pointerdown', () => seen.taps++, true);
    document.addEventListener('focusin', ({ target }) => {
      if ((target as Element).matches('input, textarea'))
        seen.fields.push((target as Element).outerHTML.slice(0, 120));
    });
    const look = () => {
      const sheet = document.querySelector<HTMLElement>('[data-slot="quick-action-sheet"]');
      if (sheet) {
        const place = `${getComputedStyle(sheet).bottom} ${sheet.offsetHeight}`;
        if (seen.places.at(-1) !== place) seen.places.push(place);
      }
      requestAnimationFrame(look);
    };
    document.addEventListener('DOMContentLoaded', look);
  });
}
const seenBy = (page: Page) =>
  page.evaluate(
    () =>
      (window as unknown as { seen: { taps: number; fields: string[]; places: string[] } }).seen,
  );

async function enter(page: Page, person: Person, path = '/') {
  await withKeyboard(page, KEYS);
  await watch(page);
  await page.goto('/sign-in');
  await person.openSession(page);
  await page.goto(path);
  expect(await page.evaluate(() => matchMedia('(pointer: coarse)').matches)).toBe(true);
}
const stands = (page: Page) =>
  expect(sheetOf(page)).toHaveCSS('transform', /^(none|matrix\(1, 0, 0, 1, 0, 0\))$/);
/** Long enough for a late focus to show itself. */
const wait = (page: Page) => page.waitForTimeout(700);

test('the sheet comes up once, on its name, and moves once more when a field is tapped', async ({
  page,
  person,
}) => {
  for (const name of ['Daily', 'Savings']) await person.createAccount(name);
  await enter(page, person);
  await expect(page.getByTestId('capital-total')).toBeVisible();
  await page.getByTestId('quick-add').tap();
  await stands(page);
  await expect(nameOf(page)).toBeFocused();
  await expect(nameOf(page)).toHaveCSS('outline-style', 'none');
  await expect(sheetOf(page)).toHaveAccessibleName(/Обновить остаток/);
  await wait(page);
  const before = await seenBy(page);
  expect(before.fields).toEqual([]);
  expect(before.places).toHaveLength(1);

  await expect(amountOf(page)).toHaveCount(0);
  await sheetOf(page).getByRole('option').first().tap();
  await expect(amountOf(page)).toBeVisible();
  expect((await seenBy(page)).fields).toEqual([]);
  await amountOf(page).tap();
  await expect(amountOf(page)).toBeFocused();
  await expect(sheetOf(page)).toHaveCSS('bottom', `${KEYS}px`);
  await expect(amountOf(page)).toBeInViewport({ ratio: 1 });
  await expect(confirmOf(page)).toBeInViewport({ ratio: 1 });
  await wait(page);
  /* One more place and no third: up over the keys, and there it stays. */
  expect((await seenBy(page)).places).toHaveLength(2);

  await page.keyboard.press('Escape');
  await expect(sheetOf(page)).toBeHidden();
  await expect(page.getByTestId('quick-add')).toBeFocused();
});

test('the kinds and the choice of an account bring no keyboard, and one that is up stays', async ({
  page,
  person,
}) => {
  const [daily] = [await person.createAccount('Daily'), await person.createAccount('Savings')];
  await enter(page, person);
  await expect(page.getByTestId('capital-total')).toBeVisible();
  await page.getByTestId('quick-add').tap();
  for (const kind of ['transfer', 'inflow', 'spend', 'balance']) {
    await page.getByTestId(`segment-${kind}`).tap();
    await expect(page.getByTestId(`${kind}-form`)).toBeVisible();
    if (kind === 'spend') await page.waitForTimeout(DOUBLE_TAP_MS + 50);
    await expect(nameOf(page)).toBeFocused();
  }
  await page.getByTestId(`balance-pick-${daily!.id}`).tap();
  await expect(page.getByTestId('balance-account')).toBeVisible();
  await wait(page);
  expect((await seenBy(page)).fields).toEqual([]);
  await expect(sheetOf(page)).toHaveCSS('bottom', '0px');

  await amountOf(page).tap();
  for (const kind of ['transfer', 'inflow', 'spend', 'balance']) {
    await page.getByTestId(`segment-${kind}`).tap();
    await expect(page.getByTestId(`${kind}-form`)).toBeVisible();
    if (kind === 'spend') await page.waitForTimeout(DOUBLE_TAP_MS + 50);
    if (kind === 'spend') {
      await expect(amountOf(page)).not.toBeFocused();
      await amountOf(page).tap();
    }
    await expect(amountOf(page)).toBeFocused();
    await expect(sheetOf(page)).toHaveCSS('bottom', `${KEYS}px`);
  }
  await expect(amountOf(page)).toHaveAttribute('inputmode', 'decimal');
  await expect(page.getByTestId('balance-note').locator('textarea, input')).not.toHaveAttribute(
    'inputmode',
  );
});

for (const count of [1, 2])
  test(`a balance takes ${count + 2} taps with ${count} account(s), including the save`, async ({
    page,
    person,
  }) => {
    await page.setViewportSize({ width: 320, height: 568 });
    const first = await person.createAccount('Daily');
    if (count > 1) await person.createAccount('Savings');
    await enter(page, person);
    await expect(page.getByTestId('capital-total')).toBeVisible();
    await page.getByTestId('quick-add').tap();
    await stands(page);
    if (count > 1) await page.getByTestId(`balance-pick-${first.id}`).tap();
    await expect(sheetOf(page).locator('[data-slot="amount-lead"]')).toHaveText('$');
    expect((await seenBy(page)).fields).toEqual([]);
    await amountOf(page).tap();
    await expect(amountOf(page)).toBeFocused();
    await page.keyboard.type('820');
    await expect(sheetOf(page)).toHaveCSS('bottom', `${KEYS}px`);
    await expect(amountOf(page)).toBeInViewport({ ratio: 1 });
    await expect(confirmOf(page)).toBeInViewport({ ratio: 1 });
    await confirmOf(page).tap();
    await expect(sheetOf(page)).toBeHidden();
    expect((await seenBy(page)).taps).toBe(count + 2);
  });

test('an empty press names the field at its edge, and brings no keyboard either', async ({
  page,
  person,
}) => {
  await person.createAccount('Daily');
  await enter(page, person);
  await expect(page.getByTestId('capital-total')).toBeVisible();
  await page.getByTestId('quick-add').tap();
  await stands(page);
  await confirmOf(page).tap();
  await expect(amountOf(page)).toHaveAttribute('aria-invalid', 'true');
  await expect(page.locator('[data-slot="quick-action-amount"]')).toBeFocused();
  await wait(page);
  expect((await seenBy(page)).fields).toEqual([]);
});

test('no form and no list with a search puts the cursor in a field as it opens', async ({
  page,
  person,
}) => {
  await person.createAccount('Daily');
  await enter(page, person);
  for (const path of [
    '/accounts/new',
    '/plan/expenses/new',
    '/plan/income/new',
    '/plan/budgets/new',
    '/goals/new',
    '/assets/new',
  ]) {
    await page.goto(path);
    await expect(page.getByTestId('form-submit'), path).toBeVisible();
    await wait(page);
    expect((await seenBy(page)).fields, path).toEqual([]);
  }
  await page.goto('/accounts/new');
  await page.getByTestId('country-trigger').tap();
  const search = page.locator('[data-slot="combobox-input"]');
  await expect(search).toBeEnabled();
  await wait(page);
  expect((await seenBy(page)).fields).toEqual([]);
  await search.tap();
  await expect(search).toBeFocused();
  await page.keyboard.type('Груз');
  await expect(search).toHaveValue('Груз');
});

for (const width of [320, 390])
  test(`an unanswered account is explained even after scrolling the list again at ${width}px`, async ({
    page,
    person,
  }) => {
    await page.setViewportSize({ width, height: width === 320 ? 568 : 844 });
    await page.emulateMedia({ reducedMotion: 'reduce' });
    for (let i = 1; i <= 25; i++) await person.createAccount(`Account ${i}`);
    await enter(page, person);
    await expect(page.getByTestId('capital-total')).toBeVisible();
    await page.getByTestId('quick-add').tap();
    await stands(page);
    const sheet = sheetOf(page);
    const body = sheet.locator('[data-slot="quick-action-body"]');
    const list = sheet.getByRole('listbox');
    const error = sheet.getByText('Выберите счёт', { exact: true });
    await expect(list.getByRole('option')).toHaveCount(25);
    await page.evaluate(() => document.fonts.ready);
    const button = await confirmOf(page).boundingBox();
    const top = () => confirmOf(page).evaluate((el) => (el as HTMLElement).offsetTop);
    const restingTop = await top();
    const bounds = await sheet.boundingBox();
    for (const fraction of [0.5, 1]) {
      await body.evaluate((el, by) => el.scrollTo(0, el.scrollHeight * by), fraction);
      expect(await body.evaluate((el) => el.scrollTop)).toBeGreaterThan(0);
      await expect(error).not.toBeInViewport();
      await confirmOf(page).tap();
      await expect(list).toHaveAccessibleDescription('Выберите счёт');
      await expect(error).toBeInViewport({ ratio: 1 });
      await expect(list).toBeFocused();
      expect(await top()).toBe(restingTop);
    }
    await list.getByRole('option').last().tap();
    await expect(amountOf(page)).toBeInViewport({ ratio: 1 });
    await expect(page.getByTestId('balance-account')).toBeInViewport({ ratio: 1 });
    expect(await sheet.boundingBox()).toEqual(bounds);
    expect(await top()).toBe(restingTop);
    /* Chromium holds :active after a tap. The button translates 1px until it is released. */
    await expect.poll(() => confirmOf(page).boundingBox()).toEqual(button);
    expect((await seenBy(page)).fields).toEqual([]);
  });

test('three balances in a row take twelve taps including Save', async ({ page, person }) => {
  const yesterday = new Date(Date.now() - 86_400_000).toISOString();
  const accounts = [];
  for (const name of ['Daily', 'Savings', 'Travel', 'Cash'])
    accounts.push(await person.createAccount(name, yesterday));
  await enter(page, person);
  await expect(page.getByTestId('capital-total')).toBeVisible();
  for (const account of accounts.slice(0, 3)) {
    await page.getByTestId('quick-add').tap();
    await stands(page);
    await page.getByTestId(`balance-pick-${account.id}`).tap();
    await amountOf(page).tap();
    await expect(amountOf(page)).toBeFocused();
    await page.keyboard.type('820');
    await confirmOf(page).tap();
    await expect(sheetOf(page)).toBeHidden();
    await wait(page);
  }
  expect((await seenBy(page)).taps).toBe(12);
  const saved = await (await person.api('GET', '/accounts')).json();
  expect(saved.filter((a: { balance: string }) => /^820(\.0+)?$/.test(a.balance))).toHaveLength(3);
});

test('returning to the account list puts the keys away and keeps the transfer', async ({
  page,
  person,
}) => {
  for (const name of ['Daily', 'Savings']) await person.createAccount(name);
  await enter(page, person);
  await expect(page.getByTestId('capital-total')).toBeVisible();
  await page.getByTestId('quick-add').tap();
  await page.getByTestId('segment-transfer').tap();
  await amountOf(page).tap();
  await page.keyboard.type('12');
  await expect(sheetOf(page)).toHaveCSS('bottom', `${KEYS}px`);
  await page.getByTestId('segment-balance').tap();
  await expect(amountOf(page)).toHaveCount(0);
  await expect(nameOf(page)).toBeFocused();
  await expect(sheetOf(page)).toHaveCSS('bottom', '0px');
  await sheetOf(page).getByRole('option').first().tap();
  await expect(amountOf(page)).toHaveValue('');
  await expect(amountOf(page)).not.toBeFocused();
  await page.getByTestId('segment-transfer').tap();
  await expect(amountOf(page)).toHaveValue('12');
});
