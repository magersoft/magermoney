import type { Page } from '@playwright/test';
import { expect, test, type Person } from './fixtures/local';
import { closed, deviceLock, lockScreen, PIN, setPin } from './support/device-lock';

/**
 * Balances nobody has updated for long, put right one after another
 * (TASK-158), in Chromium and WebKit: by touch on a small phone, by the
 * keyboard alone, without a network and across the device lock.
 */

const line = (page: Page) => page.getByTestId('old-balances');
const list = (page: Page) => page.getByTestId('old-balances-list');
const sheetOf = (page: Page) => page.locator('[data-slot="quick-action-sheet"]');
const amountOf = (page: Page) => page.locator('[data-slot="quick-action-amount"] input');
const confirmOf = (page: Page) => page.locator('[data-slot="quick-action-confirm"]');
const whose = (page: Page) => page.getByTestId('balance-of');
/** Longer than a press lets the second tap of a double one go. */
const breath = (page: Page) => page.waitForTimeout(450);

async function writtenDaysAgo(person: Person, name: string, amount: string, days: number) {
  const recordedAt = new Date(Date.now() - days * 86_400_000).toISOString();
  const answer = await person.api('POST', '/accounts', {
    name,
    bank: 'Old test provider',
    country: 'PT',
    currency: 'USD',
    kind: 'bank_account',
    openingBalance: { amount, recordedAt },
  });
  return (await answer.json()) as { id: string; name: string };
}
/** Three to put right, the longest first, and one that is fine. */
async function three(person: Person) {
  const cold = await writtenDaysAgo(person, 'Cold', '100', 90);
  const deposit = await writtenDaysAgo(person, 'Deposit', '200', 60);
  const cash = await writtenDaysAgo(person, 'Cash', '300', 30);
  await writtenDaysAgo(person, 'Daily', '400', 2);
  return { cold, deposit, cash };
}
async function enter(page: Page, person: Person, path = '/') {
  await page.goto('/sign-in');
  await person.openSession(page);
  await page.goto(path);
  await expect(page.getByTestId('capital-total')).toBeVisible();
}
const saved = async (person: Person) =>
  Object.fromEntries(
    ((await (await person.api('GET', '/accounts')).json()) as { name: string; balance: string }[])
      .map((a) => [a.name, Number(a.balance)] as const)
      .sort(),
  );
const entries = async (person: Person, id: string) =>
  ((await (await person.api('GET', `/accounts/${id}/balances`)).json()) as unknown[]).length;

/* The writes go past a worker's own requests, and a page of one test never meets another build. */
test.use({ serviceWorkers: 'block' });

test.describe('by touch on a small phone', () => {
  test.use({ hasTouch: true, viewport: { width: 320, height: 568 } });

  test('three balances take three answers, and the line is gone', async ({ page, person }) => {
    const { cold, deposit } = await three(person);
    await enter(page, person);
    const total = await page.getByTestId('capital-total').textContent();
    await line(page).tap();
    await expect(list(page).getByRole('listitem')).toHaveCount(3);
    await expect(list(page)).toContainText('Обновлён 90 дней назад');
    await page.getByTestId(`old-balance-${cold.id}`).tap();

    await expect(whose(page)).toHaveText('Cold');
    await expect(amountOf(page)).toBeFocused();
    await breath(page);
    /* Two taps in a row are one answer: the second would be about the next account. */
    const unchanged = (await page.getByTestId('balance-unchanged').boundingBox())!;
    const at = [unchanged.x + unchanged.width / 2, unchanged.y + unchanged.height / 2] as const;
    await page.touchscreen.tap(...at);
    await expect(whose(page)).toHaveText('Deposit');
    await page.touchscreen.tap(...at);
    await expect(amountOf(page)).toBeFocused();

    await page.keyboard.type('250');
    await breath(page);
    await expect(page.getByTestId('balance-change')).toContainText('50');
    await confirmOf(page).tap();
    await expect(whose(page)).toHaveText('Cash');
    await expect(amountOf(page)).toBeFocused();
    await expect(amountOf(page)).toHaveValue('');
    await breath(page);
    await page.getByTestId('balance-skip').tap();
    await expect(sheetOf(page)).toBeHidden();

    expect(await saved(person)).toEqual({ Cold: 100, Deposit: 250, Cash: 300, Daily: 400 });
    expect(await entries(person, cold.id)).toBe(2);
    expect(await entries(person, deposit.id)).toBe(2);
    await expect(page.getByTestId('capital-total')).not.toHaveText(total!);

    /* One is left, so the line opens it at once. */
    await expect(line(page)).toContainText('Cash');
    await line(page).tap();
    await expect(whose(page)).toHaveText('Cash');
    await breath(page);
    await page.getByTestId('balance-unchanged').tap();
    await expect(sheetOf(page)).toBeHidden();
    await expect(line(page)).toHaveCount(0);
    await page.reload();
    await expect(page.getByTestId('capital-total')).toBeVisible();
    await expect(line(page)).toHaveCount(0);
  });

  for (const text of [100, 200])
    test(`nothing is cut and everything can be pressed with the text at ${text} %`, async ({
      page,
      person,
    }) => {
      await writtenDaysAgo(person, 'A provider with quite a long name', '1234567.89', 90);
      const { cold } = await three(person);
      await page.addInitScript(
        (size) =>
          document.addEventListener(
            'DOMContentLoaded',
            () => (document.documentElement.style.fontSize = `${size}%`),
          ),
        text,
      );
      await enter(page, person);
      const wide = () =>
        page.evaluate(() => {
          const over = [...document.querySelectorAll<HTMLElement>('[role="dialog"], main')].filter(
            (e) => e.scrollWidth > e.clientWidth + 1,
          );
          return over.length + Number(document.documentElement.scrollWidth > innerWidth);
        });
      expect(await wide()).toBe(0);
      expect((await line(page).boundingBox())!.height).toBeGreaterThanOrEqual(44);
      await line(page).tap();
      expect(await wide()).toBe(0);
      await page.getByTestId(`old-balance-${cold.id}`).tap();
      await expect(whose(page)).toHaveText('Cold');
      await breath(page);
      expect(await wide()).toBe(0);
      for (const button of [
        page.getByTestId('balance-unchanged'),
        page.getByTestId('balance-skip'),
        confirmOf(page),
      ]) {
        await button.scrollIntoViewIfNeeded();
        await button.click({ trial: true });
        const box = (await button.boundingBox())!;
        expect(box.height).toBeGreaterThanOrEqual(44);
        expect(box.x).toBeGreaterThanOrEqual(0);
        expect(box.x + box.width).toBeLessThanOrEqual(320);
      }
    });
});

test('the keyboard alone goes through all of it, and the focus is never lost', async ({
  page,
  person,
}) => {
  await three(person);
  await enter(page, person, '/accounts');
  await line(page).focus();
  await page.keyboard.press('Enter');
  await expect(list(page)).toBeVisible();
  const first = list(page).getByRole('listitem').first().getByRole('button');
  await first.focus();
  await page.keyboard.press('Enter');
  await expect(whose(page)).toHaveText('Cold');
  await expect(amountOf(page)).toBeFocused();
  await page.keyboard.type('110');
  await breath(page);
  await page.keyboard.press('Enter');
  await expect(whose(page)).toHaveText('Deposit');
  await expect(amountOf(page)).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(sheetOf(page)).toBeHidden();
  await expect(line(page)).toBeFocused();
  expect(await saved(person)).toEqual({ Cold: 110, Deposit: 200, Cash: 300, Daily: 400 });
});

test('without a network the round goes on, and the balances leave once there is one', async ({
  page,
  person,
  whileOffline,
}) => {
  const { cold } = await three(person);
  await enter(page, person);
  await line(page).click();
  await whileOffline(async () => {
    await page.getByTestId(`old-balance-${cold.id}`).click();
    await breath(page);
    await page.getByTestId('balance-unchanged').click();
    await expect(whose(page)).toHaveText('Deposit', { timeout: 15_000 });
    await page.keyboard.type('222');
    await breath(page);
    await confirmOf(page).click();
    await expect(whose(page)).toHaveText('Cash', { timeout: 15_000 });
    await page.keyboard.press('Escape');
    await expect(line(page)).toContainText('Cash');
    expect(await entries(person, cold.id)).toBe(1);
  });
  await expect.poll(() => saved(person), { timeout: 20_000 }).toMatchObject({ Deposit: 222 });
  await expect.poll(() => entries(person, cold.id)).toBe(2);
});

test('the lock closes over a round, and it is there again at the same account', async ({
  page,
  person,
}) => {
  const { cold } = await three(person);
  await enter(page, person);
  await setPin(page);
  await closed(page);
  expect(await deviceLock(page, 'unlock', PIN)).toBe('ok');
  await expect(lockScreen(page)).toHaveCount(0);
  await line(page).click();
  await page.getByTestId(`old-balance-${cold.id}`).click();
  await breath(page);
  await page.getByTestId('balance-skip').click();
  await expect(whose(page)).toHaveText('Deposit');
  await page.keyboard.type('55');
  expect(await deviceLock(page, 'lockNow')).toBe('ok');
  await closed(page);
  await expect(sheetOf(page)).toHaveCount(0);
  await expect(page.locator('body')).not.toContainText('Deposit');
  expect(await deviceLock(page, 'unlock', PIN)).toBe('ok');
  await expect(lockScreen(page)).toHaveCount(0);
  await expect(whose(page)).toHaveText('Deposit');
  await expect(amountOf(page)).toHaveValue('55');
});

test('another person on the same device sees nothing of it', async ({ page, person, twin }) => {
  await three(person);
  await twin.createAccount('Fresh');
  await enter(page, person);
  await expect(line(page)).toBeVisible();
  await enter(page, twin);
  await expect(page.getByTestId('dash-accounts')).toContainText('Fresh');
  await expect(line(page)).toHaveCount(0);
});
