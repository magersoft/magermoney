import type { Page } from '@playwright/test';
import { expect, test } from './fixtures/local';

/**
 * Hidden amounts in the built PWA (phase 6, spec §3), in Chromium and WebKit:
 * the two moments a component test cannot vouch for, the first frames of a
 * cold start and a second window of the same browser.
 */

/** The opening balance of the fixture's account, as either half of the figure prints it. */
const AMOUNT = '734';

/** Notes the amount whenever it is readable, even for one frame, from the first byte on. */
const watch = (page: Page) =>
  page.addInitScript((amount) => {
    const seen = window as unknown as { amountSeen: boolean };
    seen.amountSeen = false;
    // Ids and addresses are random and may hold the same digits; nobody reads those.
    const spoken = ['aria-label', 'aria-valuetext', 'aria-description', 'title', 'alt', 'value'];
    const look = () => {
      if (seen.amountSeen) return;
      const text = [document.title, document.body?.textContent ?? ''];
      for (const el of document.querySelectorAll(spoken.map((a) => `[${a}]`).join()))
        text.push(...spoken.map((a) => el.getAttribute(a) ?? ''));
      for (const el of document.querySelectorAll('input, textarea'))
        text.push((el as HTMLInputElement).value);
      seen.amountSeen = text.some((t) => t.includes(amount));
    };
    new MutationObserver(look).observe(document, {
      subtree: true,
      childList: true,
      characterData: true,
      attributes: true,
    });
  }, AMOUNT);
const amountSeen = (page: Page) =>
  page.evaluate(() => (window as unknown as { amountSeen: boolean }).amountSeen);

/** The choice reached the device. The page masks first and writes after, so its look does not tell. */
const hiddenOnDevice = (page: Page) =>
  page.evaluate(
    () =>
      new Promise<boolean>((resolve, reject) => {
        const request = indexedDB.open('magermoney-privacy');
        request.onerror = () => reject(request.error);
        request.onsuccess = () => {
          const db = request.result;
          const rows = db.transaction('owners').objectStore('owners').getAll();
          rows.onsuccess = () => {
            db.close();
            resolve(rows.result.some((row: { hidden: boolean }) => row.hidden));
          };
        };
      }),
  );

test('a cold start never shows an amount that was hidden before it', async ({ page, person }) => {
  const account = await person.createAccount('Hidden amounts account');
  const row = page.getByRole('link', { name: account.name });
  await watch(page);
  await page.goto('/sign-in');
  await person.openSession(page);

  // The watcher does see the amount while it is shown, or the rest proves nothing.
  await page.goto('/accounts');
  await expect(row).toContainText(AMOUNT);
  expect(await amountSeen(page)).toBe(true);

  await page.goto('/settings');
  const setting = page.getByTestId('settings-hide-amounts');
  await setting.focus();
  await page.keyboard.press('Space');
  await expect(setting).toBeChecked();
  await expect.poll(() => hiddenOnDevice(page)).toBe(true);

  for (const path of ['/accounts', '/']) {
    await page.goto(path);
    if (path === '/accounts') {
      await expect(row).toContainText('Сумма скрыта');
      await row.click();
      await expect(page.getByTestId('account-card')).toContainText('Сумма скрыта');
    } else {
      const eye = page.getByTestId('home-hide-amounts');
      await expect(eye).toHaveAttribute('aria-pressed', 'true');
      await expect(page.getByTestId('capital-total')).toContainText('Сумма скрыта');
    }
    expect(await amountSeen(page)).toBe(false);
  }
});

test('hiding in one window hides the other, whose reveal and draft are its own', async ({
  page,
  person,
  otherTab,
}) => {
  const account = await person.createAccount('Two windows account');
  await page.goto('/sign-in');
  await person.openSession(page);
  await page.goto('/');
  const eye = page.getByTestId('home-hide-amounts');
  await expect(eye).toHaveAttribute('aria-pressed', 'false');

  const other = await otherTab(`/accounts/${account.id}`);
  const card = other.getByTestId('account-card');
  await expect(card).toContainText(AMOUNT);

  // From the keyboard, and the other window follows without being touched.
  await eye.focus();
  await page.keyboard.press('Enter');
  await expect(eye).toHaveAttribute('aria-pressed', 'true');
  await expect(card).toContainText('Сумма скрыта');
  await expect(card).not.toContainText(AMOUNT);

  // Typing is what the other window asks for, and only there.
  await other.getByTestId('account-record').click();
  const field = other.locator('[data-slot="quick-action-amount"] [data-slot="hidden-field"]');
  const amount = other.locator('[data-slot="quick-action-amount"] input');
  await expect(field).toBeVisible();
  await expect(amount).toHaveCount(0);
  await expect(other.getByTestId('balance-note')).toHaveCount(0);
  const reveal = other.getByTestId('reveal-amounts').getByRole('button', { name: 'Показать' });
  await field.click();
  await reveal.click();
  await expect(amount).toBeFocused();
  await amount.fill('55');
  await expect(eye).toHaveAttribute('aria-pressed', 'true');

  // Hiding again takes the reveal back, and the draft waits off the page.
  await eye.click();
  await expect(eye).toHaveAttribute('aria-pressed', 'false');
  await eye.click();
  await expect(eye).toHaveAttribute('aria-pressed', 'true');
  await expect(field).toBeVisible();
  await expect(amount).toHaveCount(0);

  await field.click();
  await reveal.click();
  await expect(amount).toHaveValue('55');
});
