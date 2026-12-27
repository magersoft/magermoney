import { expect, test } from './fixtures/local';

test('a stalled financial database does not leave the first screen blank', async ({ page }) => {
  await page.addInitScript(() => {
    const open = indexedDB.open.bind(indexedDB);
    indexedDB.open = (name, version) => {
      if (name === 'keyval-store' && !sessionStorage.getItem('allow-open')) {
        document.documentElement.dataset.opening = 'true';
        return {} as IDBOpenDBRequest;
      }
      return open(name, version);
    };
  });
  await page.goto('/sign-in');
  await expect(page.locator('html')).toHaveAttribute('data-opening', 'true');
  await expect(page.getByRole('alert')).toContainText('Без сети новые записи не сохраняются', {
    timeout: 8000,
  });
  await expect(page.locator('input')).toHaveCount(0);
  const retry = page.getByRole('button', { name: 'Повторить' });
  await expect(retry).toBeEnabled();
  await page.evaluate(() => sessionStorage.setItem('allow-open', 'true'));
  await retry.click();
  await expect(page.getByRole('heading', { name: 'Вход' })).toBeVisible();
});

test('a failed read warns in English before a form can claim an offline save', async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem('locale', 'en');
    const open = indexedDB.open.bind(indexedDB);
    indexedDB.open = (name, version) => {
      if (name === 'keyval-store' && !sessionStorage.getItem('allow-open')) {
        throw new DOMException('Denied', 'SecurityError');
      }
      return open(name, version);
    };
  });
  await page.goto('/sign-in');
  await expect(page.getByRole('alert')).toContainText('New entries cannot be saved offline');
  await expect(page.locator('input')).toHaveCount(0);
  await page.evaluate(() => sessionStorage.setItem('allow-open', 'true'));
  await page.getByRole('button', { name: 'Retry' }).click();
  await expect(page.getByRole('heading', { name: 'Sign in' })).toBeVisible();
});
