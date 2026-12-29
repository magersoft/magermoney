import { expect, type Page } from '@playwright/test';

// Local Auth can refuse a second letter in the same second. A slow success
// can also replace the form between attempts. Never press a vanished button.
export async function requestLetter(page: Page, auth: string, email: string) {
  const field = page.locator('#email');
  const send = page.locator('form button[type="submit"]:enabled');
  await field.fill(email);
  await expect(async () => {
    if (await send.isVisible()) await send.click({ timeout: 1000 });
    await expect(page.getByRole('heading', { name: 'Проверьте почту' })).toBeVisible({
      timeout: 1000,
    });
  }).toPass();
  await expect(field).toHaveCount(0);
  return letterTo(auth, email);
}

/** The link in the letter as it came, from the mailbox of the local stack. The letter is taken out of it. */
export async function letterTo(auth: string, email: string) {
  // Beside its Auth, as in the default ports (54321 and 54324): a stack of its own has its own mailbox.
  const box = auth.replace(/:(\d+)$/, (_, port) => `:${Number(port) + 3}`);
  const about = `query=${encodeURIComponent(`to:${email}`)}`;
  let id: string | undefined;
  await expect
    .poll(async () => {
      const found = await (await fetch(`${box}/api/v1/search?${about}`)).json();
      return (id = found.messages[0]?.ID);
    })
    .toBeTruthy();
  const { HTML } = await (await fetch(`${box}/api/v1/message/${id}`)).json();
  await fetch(`${box}/api/v1/search?${about}`, { method: 'DELETE' });
  return (HTML as string).match(/href="([^"]+verify[^"]+)"/)![1]!.replaceAll('&amp;', '&');
}
