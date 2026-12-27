import type { Page } from '@playwright/test';
import { expect, test } from './fixtures/local';
import {
  chunksWith,
  closed,
  deviceLock,
  forget,
  lockScreen,
  PIN,
  seen,
  setPin,
  watch,
} from './support/device-lock';

/**
 * What a person comes back to after the closed screen, and how they get out of
 * it (ADR 0024), in the built PWA in Chromium and WebKit.
 */

/** The session ends in another tab: the token is gone from the device, and the provider says so. */
const endSession = (page: Page) =>
  page.evaluate(() => {
    const name = Object.keys(localStorage).find((key) => /^sb-.*-auth-token$/.test(key))!;
    localStorage.removeItem(name);
    const channel = new BroadcastChannel(name);
    channel.postMessage({ event: 'SIGNED_OUT', session: null });
    channel.close();
  });

/** "Forgot PIN" has no button yet (TASK-121), so its own action is called. */
const forgotPin = (page: Page) =>
  page.evaluate(() => {
    const root = document.querySelector('#app') as unknown as {
      __vue_app__: { _context: { provides: Record<symbol, { start(): unknown }> } };
    };
    const provided = root.__vue_app__._context.provides;
    const key = Object.getOwnPropertySymbols(provided).find((s) => s.description === 'pin-reset')!;
    void provided[key]!.start();
  });

/** From the Plan's own link: a new page would close the lock, and Back would load another. */
async function fillWizard(page: Page) {
  await page.getByTestId('budgets-add').first().click();
  await page.getByTestId('budget-next').click();
  await page.getByTestId('budget-next').click();
  await page.getByTestId('budget-chip-groceries').click();
  await expect(page.getByTestId('budget-chip-groceries')).toHaveAttribute('aria-pressed', 'true');
}
const unlock = async (page: Page) => {
  expect(await deviceLock(page, 'unlock', PIN)).toBe('ok');
  await expect(lockScreen(page)).toHaveCount(0);
};

test('a session that ends under a half-filled wizard leads to sign-in, locked or not', async ({
  page,
  person,
}) => {
  await page.goto('/sign-in');
  for (const how of ['without a PIN', 'open', 'closed', 'forgotten']) {
    await person.openSession(page);
    await page.goto('/plan?tab=budgets');
    if (how === 'open') await setPin(page);
    if (how !== 'without a PIN') {
      await closed(page);
      await unlock(page);
    }
    await fillWizard(page);
    if (how === 'closed' || how === 'forgotten') {
      expect(await deviceLock(page, 'lockNow')).toBe('ok');
      await closed(page);
    }
    await (how === 'forgotten' ? forgotPin(page) : endSession(page));
    await page.waitForURL((url) => url.pathname === '/sign-in');
    await expect(page.locator('main input[type="email"]'), how).toBeVisible();
    await expect(page.getByRole('alertdialog')).toHaveCount(0);
    const query = new URL(page.url()).searchParams;
    expect(query.get('redirect'), how).toBe('/plan/budgets/new');
    expect(query.has('reset'), how).toBe(how === 'forgotten');
  }
});

test('a question that opens behind the lock hides it from no one, and waits for its answer', async ({
  page,
  person,
}) => {
  await page.goto('/sign-in');
  await person.openSession(page);
  await page.goto('/plan?tab=budgets');
  await setPin(page);
  await closed(page);
  await unlock(page);
  await fillWizard(page);
  expect(await deviceLock(page, 'lockNow')).toBe('ok');
  await closed(page);
  await page.evaluate(() => history.back());
  await page.waitForTimeout(500);
  // By its role: what is hidden from a reader is not found this way.
  await expect(page.getByRole('heading', { name: 'Экран закрыт' })).toBeVisible();
  await expect(page.getByRole('alertdialog')).toHaveCount(0);
  await unlock(page);
  await expect(page.getByRole('alertdialog')).toBeVisible();
  await expect
    .poll(() => page.evaluate(() => !!document.activeElement?.closest('[role="alertdialog"]')))
    .toBe(true);
  await page.getByTestId('form-stay').click();
  await expect(page.getByTestId('budget-chip-groceries')).toHaveAttribute('aria-pressed', 'true');
});

for (const viewport of [
  { width: 390, height: 600 },
  { width: 1280, height: 420 },
])
  test(`after a PIN the page is where it was, ${viewport.width} wide`, async ({ page, person }) => {
    await page.setViewportSize(viewport);
    const account = await person.createAccount('Copper jar');
    await page.goto('/sign-in');
    await person.openSession(page);
    await page.goto(`/accounts/${account.id}/edit`);
    await setPin(page);
    await closed(page);
    await unlock(page);

    const field = page.getByTestId('form-bank').locator('input');
    await field.fill('Written by hand');
    await field.evaluate((el: HTMLInputElement) => el.setSelectionRange(3, 7));
    await page.evaluate(() => scrollTo(0, 150));
    await expect.poll(() => page.evaluate(() => scrollY)).toBe(150);
    // Browsers keep titles in the history, and the menu of the Back button shows them.
    expect(await page.title()).not.toContain(account.name);
    expect(await deviceLock(page, 'lockNow')).toBe('ok');
    await closed(page);
    await unlock(page);

    await expect(field).toBeFocused();
    await expect(field).toHaveValue('Written by hand');
    expect(
      await field.evaluate((el: HTMLInputElement) => [el.selectionStart, el.selectionEnd]),
    ).toEqual([3, 7]);
    expect(await page.evaluate(() => scrollY)).toBe(150);
  });

test('the press that brings a person back lands, and an open sheet keeps its scroll', async ({
  page,
  person,
}) => {
  await page.setViewportSize({ width: 390, height: 420 });
  const account = await person.createAccount('Copper jar');
  await page.goto('/sign-in');
  await person.openSession(page);
  await page.goto(`/accounts/${account.id}`);
  await setPin(page);
  await closed(page);
  await unlock(page);
  await expect(page.getByTestId('account-card')).toContainText(account.name);
  expect(await page.title()).not.toContain(account.name);

  const record = page.getByTestId('account-record');
  await record.scrollIntoViewIfNeeded();
  const box = (await record.boundingBox())!;
  for (let i = 0; i < 6; i++) {
    // What a browser does with a press in a window behind another one: focus, then the press.
    await page.evaluate(() =>
      addEventListener('pointerdown', () => dispatchEvent(new Event('focus')), {
        once: true,
        capture: true,
      }),
    );
    await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
    await expect(page.getByTestId('balance-form')).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.getByTestId('balance-form')).toBeHidden();
  }

  /** A sheet too tall for the window, scrolled down: by focus alone, and by a PIN. */
  await page.setViewportSize({ width: 390, height: 300 });
  await record.click();
  const inside = (to?: number) =>
    page.getByRole('dialog').evaluate((sheet, to) => {
      const part = [sheet, ...sheet.querySelectorAll('*')].find(
        (el) =>
          el.scrollHeight > el.clientHeight + 30 &&
          /auto|scroll/.test(getComputedStyle(el).overflowY),
      )!;
      if (to !== undefined) part.scrollTop = to;
      return part.scrollTop;
    }, to);
  expect(await inside(25)).toBe(25);
  await page.evaluate(() => dispatchEvent(new Event('focus')));
  await page.waitForTimeout(200);
  expect(await inside()).toBe(25);
  expect(await deviceLock(page, 'lockNow')).toBe('ok');
  await closed(page);
  await unlock(page);
  expect(await inside()).toBe(25);
});

test('two panes come back with the same account, sheet and typed amount', async ({
  page,
  person,
}) => {
  await page.setViewportSize({ width: 1440, height: 420 });
  const names = ['Amber', 'Birch', 'Cedar', 'Delta', 'Ember', 'Fjord', 'Grove', 'Heath'];
  const made = [];
  for (const name of names) made.push(await person.createAccount(`${name} pocket`));
  await watch(
    page,
    made.map((account) => account.name),
  );
  await page.goto('/sign-in');
  await person.openSession(page);
  await page.goto('/accounts');
  await setPin(page);
  await closed(page);
  await unlock(page);

  const list = page.getByTestId('accounts-list');
  const card = page.getByTestId('account-card');
  const row = (id: string) => page.getByTestId(`account-row-${id}`);
  const marked = page.locator('main [aria-current="true"]');
  /** Both panes, one account in them, one picture, and nobody's name in the tab. */
  async function whole(title: string, id: string, name: string) {
    await expect(list).toBeVisible();
    await expect(card).toHaveCount(1);
    await expect(card).toContainText(name);
    await expect(marked).toHaveCount(1);
    await expect(row(id)).toHaveAttribute('aria-current', 'true');
    await expect(page.locator('[data-slot="relief-stage"]')).toHaveCount(1);
    expect(await page.locator('canvas').count()).toBeLessThanOrEqual(1);
    await expect(page).toHaveTitle(title);
  }
  async function shut() {
    expect(await deviceLock(page, 'lockNow')).toBe('ok');
    await closed(page);
    await forget(page);
    expect(await seen(page)).toEqual([]);
    await expect(page).toHaveTitle('Magermoney');
  }

  // Nobody chose an account, and the first stands open.
  await expect(marked).toHaveCount(1);
  const standing = made.find(({ name }) => name === names[0] + ' pocket')!;
  await whole('Счета — Magermoney', standing.id, standing.name);
  await shut();
  await unlock(page);
  await expect(page).toHaveURL(/\/accounts$/);
  await whole('Счета — Magermoney', standing.id, standing.name);

  // One is chosen, the list is scrolled to it, and an amount is being typed.
  const chosen = made.at(-1)!;
  await row(chosen.id).click();
  await whole('Счёт — Magermoney', chosen.id, chosen.name);
  const pane = page.getByTestId('accounts-screen').locator('> section').first();
  const scrolled = () => pane.evaluate((el) => el.scrollTop);
  await expect.poll(scrolled).toBeGreaterThan(0);
  const at = await scrolled();
  await page.getByTestId('account-record').click();
  const amount = page.getByRole('dialog').getByRole('textbox').first();
  await amount.fill('41');
  await shut();
  await unlock(page);
  await expect(page.getByRole('dialog')).toHaveCount(1);
  await expect(amount).toHaveValue('41');
  await expect(amount).toBeFocused();
  await whole('Счёт — Magermoney', chosen.id, chosen.name);
  expect(await scrolled()).toBe(at);

  // The window gets narrow behind the lock: one pane, and the sheet is still the same.
  await shut();
  await page.setViewportSize({ width: 390, height: 844 });
  await unlock(page);
  await expect(amount).toHaveValue('41');
  await expect(list).toHaveCount(0);
  await expect(card).toHaveCount(1);
  await expect(card).toContainText(chosen.name);
  await expect(page).toHaveTitle('Счёт — Magermoney');
});

test('a window left open over a sleeping computer closes by itself on waking', async ({
  page,
  person,
}) => {
  await page.goto('/sign-in');
  await person.openSession(page);
  await page.goto('/plan');
  await setPin(page);
  await closed(page);
  await unlock(page);
  // Nothing happens in the window longer than it takes to look at the clock.
  await page.waitForTimeout(2500);
  await expect(lockScreen(page)).toHaveCount(0);
  await page.evaluate(() => {
    const real = Date.now;
    Date.now = () => real() + 300_000;
  });
  await closed(page);
});

test('the PIN module that did not load is asked for again, for real', async ({
  browser,
  person,
}) => {
  // Without the worker, which would have the file already.
  const context = await browser.newContext({ serviceWorkers: 'block' });
  try {
    const page = await context.newPage();
    const [chunk] = chunksWith('PBKDF2');
    const asked: string[] = [];
    let status = 200;
    await page.route(`**${chunk}*`, (route) => {
      asked.push(route.request().url());
      return status === 200 ? route.fallback() : route.fulfill({ status });
    });
    await page.goto('/sign-in');
    await person.openSession(page);
    await page.goto('/plan');
    await setPin(page);
    await closed(page);
    status = 503;
    let loads = 0;
    page.on('load', () => loads++);
    await page.goto('/plan');
    const alert = lockScreen(page).getByRole('alert');
    await expect(alert).toBeVisible();
    asked.length = 0;
    const retry = page.getByTestId('lock-retry');
    await expect(page.getByTestId('lock-reload')).toHaveCount(0);
    await retry.click();
    // A person who does write behind the lock is told what a reload costs, and presses it themselves.
    await expect(page.getByTestId('lock-reload')).toBeVisible();
    await expect(alert).toContainText('пропадёт');
    expect(asked.length).toBeGreaterThan(0);
    asked.length = 0;
    status = 200;
    await retry.click();
    await expect(alert).toHaveCount(0);
    expect(asked.length).toBeGreaterThan(0);
    expect(loads).toBe(1);
  } finally {
    await context.close();
  }
});
