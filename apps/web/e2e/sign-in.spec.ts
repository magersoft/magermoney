import { expect, test } from './fixtures/local';
import { letterTo } from './support/mailbox';

/** TASK-125: the way in by a letter, as a person walks it. No session is put on the device here. */

test('a letter leads back to the screen that was asked for, and a wrong or spent link leads nowhere', async ({
  page,
  person,
  environment,
  followMagicLink,
}) => {
  const account = await person.createAccount('Way back');
  const signedIn = () =>
    page.evaluate(() => Object.keys(localStorage).some((key) => /^sb-.*-auth-token$/.test(key)));
  const failed = page.getByRole('heading', { name: 'Ссылка не сработала' });
  const send = async () => {
    await page.locator('#email').fill(person.email);
    // Auth sends one letter a second to a person, and the account above took a link of its own.
    await expect(async () => {
      await page.locator('form button[type="submit"]').click({ timeout: 1000 });
      await expect(page.locator('#email')).toHaveCount(0, { timeout: 1000 });
    }).toPass();
    return letterTo(environment.auth, person.email);
  };

  // Somebody else's address in the link: the letter is sent without it.
  await page.goto('/sign-in?redirect=//evil.test/steal');
  const callback = new URL(new URL(await send()).searchParams.get('redirect_to')!);
  expect([callback.origin, callback.searchParams.has('redirect')]).toEqual([
    environment.web,
    false,
  ]);
  // The letter was asked for here, so the wrong code goes all the way to the server and is refused there.
  await page.goto('/auth/callback?code=00000000-0000-4000-8000-000000000000&redirect=/settings');
  await expect(failed).toBeVisible();
  expect(await signedIn()).toBe(false);
  await page.goto('/settings');
  await expect(page).toHaveURL(/\/sign-in\?redirect=\/settings$/);

  await page.goto(`/accounts/${account.id}`);
  await expect(page).toHaveURL(new RegExp(`/sign-in\\?redirect=/accounts/${account.id}$`));
  const link = await send();
  await followMagicLink(link);
  await expect(page).toHaveURL(new RegExp(`/accounts/${account.id}$`));
  await expect(page.getByTestId('account-card')).toContainText('734,29');
  expect(await signedIn()).toBe(true);

  // The same letter once more. It opens nothing, and takes nothing from who is in already.
  await followMagicLink(link);
  await expect(failed).toBeVisible();
  await page.goto('/sign-in?redirect=//evil.test/steal');
  await expect(page).toHaveURL(environment.web + '/');
  await expect(page.getByTestId('dash-accounts')).toContainText(account.name);
});
