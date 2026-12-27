import { expect, test } from './fixtures/local';

test('opens the built PWA, signs in and reads an Account', async ({
  page,
  person,
  environment,
}) => {
  const account = await person.createAccount('PWA test account');

  await page.goto('/sign-in');
  await expect(page.getByRole('heading', { name: 'Вход' })).toBeVisible();

  const accounts = page.waitForResponse(
    (response) =>
      response.url() === environment.api + '/accounts' &&
      response.request().method() === 'GET' &&
      response.ok(),
  );
  await person.openSession(page);
  await page.goto('/accounts');
  await accounts;

  await expect(page.getByRole('link', { name: account.name })).toBeVisible();
  expect(new URL(page.url()).origin === environment.web).toBe(true);
  await expect.poll(() => page.evaluate(() => !!navigator.serviceWorker.controller)).toBe(true);
});
