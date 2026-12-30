import { DOUBLE_TAP_MS } from './support/double-tap';
import type { Locator, Page } from '@playwright/test';
import { expect, test, type Person } from './fixtures/local';

/**
 * A sheet pulled down with a finger (TASK-157). Real touches, because what is a
 * scroll, a tap or a drag is the browser's to judge, and only Chromium lets a
 * test make them.
 */
test.use({ serviceWorkers: 'block', hasTouch: true, isMobile: true });

const operation = (page: Page) => page.locator('[data-slot="quick-action-sheet"]');
const amount = (page: Page) => page.locator('[data-slot="quick-action-amount"] input');
const heading = (page: Page) =>
  page.locator('[data-slot="quick-action-top"] header, [data-slot="spend-nav"]');
const plain = (page: Page) => page.locator('[data-slot="sheet-content"]');

/** Down by `by` px from the middle of `from`, slowly enough not to be a flick. */
async function pull(page: Page, from: Locator, by: number, { steps = 12, wait = 30 } = {}) {
  const box = (await from.boundingBox())!;
  // The purchase has a close button on the left. Drag the bar between its controls.
  const nav = (await from.getAttribute('data-slot')) === 'spend-nav';
  const x = box.x + (nav ? box.width / 2 : Math.min(box.width / 2, 60));
  const y = box.y + box.height / 2;
  const cdp = await page.context().newCDPSession(page);
  const touch = (type: 'touchStart' | 'touchMove' | 'touchEnd', at?: number) =>
    cdp.send('Input.dispatchTouchEvent', {
      type,
      touchPoints: at === undefined ? [] : [{ x, y: at }],
    });
  await touch('touchStart', y);
  for (let i = 1; i <= steps; i++) {
    await touch('touchMove', y + (by * i) / steps);
    await page.waitForTimeout(wait);
  }
  await touch('touchEnd');
  // Longer than the sheet takes to leave, so «still here» means it stays.
  await page.waitForTimeout(500);
}

/** Shorter than what closes a sheet, and fast: a touch made here takes some 50ms to arrive. */
const FLICK = [110, { steps: 2, wait: 0 }] as const;

async function openOperation(page: Page, person: Person) {
  await person.createAccount('Main');
  await page.goto('/sign-in');
  await person.openSession(page);
  await page.goto('/');
  await expect(page.getByTestId('capital-total')).toBeVisible();
  await page.getByTestId('quick-add').click();
  await expect(operation(page)).toBeVisible();
  await page.waitForTimeout(300);
}

test('the operation sheet is not closed by its amount, and keeps what is typed', async ({
  page,
  person,
}) => {
  await openOperation(page, person);
  await pull(page, amount(page), 300);
  await expect(operation(page)).toBeVisible();

  await amount(page).fill('4567');
  const typed = await amount(page).inputValue();
  await pull(page, amount(page), 300);
  await pull(page, page.locator('[data-slot="quick-action-confirm"]'), 150);
  await pull(page, heading(page), ...FLICK);
  await expect(operation(page)).toBeVisible();
  await expect(operation(page)).toHaveCSS('transform', /none|matrix\(1, 0, 0, 1, 0, 0\)/);
  await expect(amount(page)).toHaveValue(typed);

  await pull(page, heading(page), 200);
  await expect(operation(page)).toHaveCount(0);
});

test('with nothing typed the operation sheet closes as ever', async ({ page, person }) => {
  await openOperation(page, person);
  await pull(page, page.locator('[data-slot="quick-action-confirm"]'), 140);
  await expect(operation(page)).toHaveCount(0);

  await page.getByTestId('quick-add').click();
  await expect(operation(page)).toBeVisible();
  await page.waitForTimeout(300);
  await pull(page, heading(page), ...FLICK);
  await expect(operation(page)).toHaveCount(0);
});

/**
 * Every kind is a sheet of its own to the code and one sheet to the person: what
 * is typed in one is there while they look at another, and after they are back.
 */
test('what is typed under one kind is kept while another is looked at', async ({
  page,
  person,
}) => {
  await openOperation(page, person);
  const kind = (name: string) => page.getByTestId(`segment-${name}`).click();
  const settled = () => page.waitForTimeout(DOUBLE_TAP_MS + 50);
  await kind('transfer');
  await amount(page).fill('4567');
  // Come back to, it is written with a space between the thousands.
  const typed = /^4\s?567$/;

  await kind('spend');
  await settled();
  await expect(amount(page)).toHaveValue('');
  await pull(page, page.locator('[data-slot="quick-action-confirm"]'), 200);
  await expect(page.getByTestId('spend-form')).toBeVisible();
  await pull(page, heading(page), ...FLICK);
  await page.touchscreen.tap(195, 12);
  await settled();
  await expect(operation(page)).toBeVisible();

  await kind('transfer');
  await settled();
  await expect(amount(page)).toHaveValue(typed);
  await pull(page, heading(page), ...FLICK);
  await expect(amount(page)).toHaveValue(typed);

  // Erased where it was typed, there is nothing to lose any more.
  await amount(page).fill('');
  await kind('spend');
  await settled();
  await pull(page, heading(page), ...FLICK);
  await expect(operation(page)).toHaveCount(0);
});

test('a tap beside the sheet closes it only while nothing is typed', async ({ page, person }) => {
  await openOperation(page, person);
  await page.touchscreen.tap(195, 12);
  await expect(operation(page)).toHaveCount(0);

  const again = async () => {
    await page.getByTestId('quick-add').click();
    await expect(operation(page)).toBeVisible();
    await page.waitForTimeout(300);
    await amount(page).fill('4567');
  };
  await again();
  const typed = await amount(page).inputValue();
  await page.touchscreen.tap(195, 12);
  await page.waitForTimeout(500);
  await expect(amount(page)).toHaveValue(typed);
  await page.locator('[data-slot="quick-action-close"]').tap();
  await expect(operation(page)).toHaveCount(0);

  await again();
  await page.keyboard.press('Escape');
  await expect(operation(page)).toHaveCount(0);
});

test('a long sheet shows its cross to a tap that does not close it', async ({ page, person }) => {
  await page.setViewportSize({ width: 320, height: 568 });
  await openOperation(page, person);
  await page.getByTestId('segment-inflow').click();
  await amount(page).fill('4567');
  const cross = page.locator('[data-slot="quick-action-close"]');
  await page
    .locator('[data-slot="quick-action-body"]')
    .evaluate((body) => (body.scrollTop = body.scrollHeight));
  await expect(cross).not.toBeInViewport();
  await page.touchscreen.tap(160, 12);
  await expect(cross).toBeInViewport({ ratio: 1 });
  await cross.tap();
  await expect(operation(page)).toHaveCount(0);
});

test('an ordinary bottom sheet follows the same rule', async ({ page, person }) => {
  // The filter is offered once there is something to choose between.
  for (const name of ['Main', 'Other']) await person.createAccount(name);
  await page.goto('/sign-in');
  await person.openSession(page);
  await page.goto('/accounts');
  const open = async () => {
    await page.getByTestId('accounts-filter-open').click();
    await expect(plain(page)).toBeVisible();
    await page.waitForTimeout(300);
  };
  const least = page.getByTestId('filter-min').locator('input');

  await open();
  await pull(page, least, 200);
  await expect(plain(page)).toBeVisible();
  await pull(page, page.getByTestId('filter-apply'), 200);
  await expect(plain(page)).toHaveCount(0);

  await open();
  await least.fill('12');
  await pull(page, page.getByTestId('filter-apply'), 200);
  await page.touchscreen.tap(195, 12);
  await page.waitForTimeout(500);
  await expect(least).toHaveValue('12');
  await pull(page, page.locator('[data-slot="sheet-title"]'), 200);
  await expect(plain(page)).toHaveCount(0);

  // What the sheet opened with is not what was typed in it: there is nothing to lose.
  await open();
  await least.fill('12');
  await page.getByTestId('filter-apply').click();
  await open();
  await expect(least).toHaveValue('12');
  await page.touchscreen.tap(195, 12);
  await expect(plain(page)).toHaveCount(0);
});
