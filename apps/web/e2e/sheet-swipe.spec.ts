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
const heading = (page: Page) => page.locator('[data-slot="quick-action-top"] header');
const plain = (page: Page) => page.locator('[data-slot="sheet-content"]');

/** Down by `by` px from the middle of `from`, slowly enough not to be a flick. */
async function pull(page: Page, from: Locator, by: number, { steps = 12, wait = 30 } = {}) {
  const box = (await from.boundingBox())!;
  const x = box.x + Math.min(box.width / 2, 60);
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

test('an ordinary bottom sheet follows the same rule', async ({ page, person }) => {
  await page.goto('/sign-in');
  await person.openSession(page);
  await page.goto('/settings/rates');
  const open = async () => {
    await page.getByTestId('rates-set-manual').click();
    await expect(plain(page)).toBeVisible();
    await page.waitForTimeout(300);
  };
  const value = page.getByTestId('manual-value');

  await open();
  await pull(page, value, 200);
  await expect(plain(page)).toBeVisible();
  await pull(page, page.getByTestId('manual-save'), 130);
  await expect(plain(page)).toHaveCount(0);

  await open();
  await value.fill('12');
  await pull(page, page.getByTestId('manual-base'), 200);
  await expect(plain(page)).toBeVisible();
  await expect(value).toHaveValue('12');
  await pull(page, page.locator('[data-slot="sheet-title"]'), 200);
  await expect(plain(page)).toHaveCount(0);
});
