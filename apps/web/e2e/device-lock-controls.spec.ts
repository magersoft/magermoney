import type { Locator, Page } from '@playwright/test';
import { expect, test } from './fixtures/local';
import { closed, lockScreen, PIN, setPin } from './support/device-lock';

/**
 * The lock's own buttons and fields in the built PWA, with nothing but a
 * keyboard, in Chromium and WebKit (TASK-121). The passkey is in
 * `device-lock-passkey.spec.ts`: only Chromium has a stand-in for one.
 */

const NEXT = '246801';

/** Safari's own Tab stops at fields only. With Option it stops at everything, as Tab does elsewhere. */
async function tabTo(page: Page, target: Locator) {
  const webkit = page.context().browser()?.browserType().name() === 'webkit';
  await expect(target).toBeVisible();
  for (let i = 0; i < 60; i++) {
    if (await target.evaluate((el) => el === document.activeElement)) return;
    await page.keyboard.press(webkit ? 'Alt+Tab' : 'Tab');
  }
  throw new Error('The keyboard does not reach the control');
}
async function press(page: Page, target: Locator) {
  await tabTo(page, target);
  await page.keyboard.press('Enter');
}
const row = (page: Page, name: string) => page.getByTestId(`lock-row-${name}`).locator('> button');
const fields = (page: Page) => page.locator('main [data-slot="pin-field"] input');
const notice = (page: Page) => page.getByTestId('lock-notice');
/** The sixth digit is the whole of it. */
async function open(page: Page, pin: string) {
  await closed(page);
  await tabTo(page, lockScreen(page).locator('[data-slot="pin-field"] input'));
  await page.keyboard.type(pin);
}

for (const locale of ['ru', 'en'])
  test(`the lock is set, closed everywhere, changed and taken off by keyboard, in ${locale}`, async ({
    page,
    person,
    otherTab,
  }) => {
    await person.api('GET', '/me');
    await person.api('PATCH', '/me', { locale });
    await page.goto('/sign-in');
    await person.openSession(page);
    await page.goto('/settings');
    await expect(page.locator('html')).toHaveAttribute('lang', locale);
    await press(page, page.getByTestId('settings-lock'));

    await tabTo(page, fields(page).first());
    await page.keyboard.type(PIN);
    await expect(fields(page).nth(1)).toBeFocused();
    await page.keyboard.type(PIN);
    await page.keyboard.press('Enter');
    await open(page, PIN);
    await expect(notice(page)).toBeFocused();

    const other = await otherTab('/settings');
    await open(other, PIN);
    await expect(lockScreen(other)).toHaveCount(0);
    await page.bringToFront();
    await press(page, page.getByTestId('lock-now'));
    await closed(page);
    await closed(other);
    await page.bringToFront();
    await open(page, '000000');
    await expect(lockScreen(page).getByRole('alert')).toBeVisible();
    await expect(lockScreen(page).locator('[data-slot="pin-field"] input')).toBeFocused();
    await page.keyboard.type(PIN);
    await expect(lockScreen(page)).toHaveCount(0);

    await press(page, row(page, 'change'));
    await tabTo(page, fields(page).first());
    for (const digits of [PIN, NEXT, NEXT]) await page.keyboard.type(digits);
    await page.keyboard.press('Enter');
    await open(page, NEXT);
    await expect(notice(page)).toBeFocused();

    await press(page, row(page, 'off'));
    await tabTo(page, fields(page).first());
    await page.keyboard.type(NEXT);
    await page.keyboard.press('Enter');
    await expect(page.getByTestId('pin-setup')).toBeVisible();
    await expect(notice(page)).toBeFocused();
    await page.reload();
    await expect(page.getByTestId('pin-setup')).toBeVisible();
    await expect(lockScreen(page)).toHaveCount(0);
  });

test('"Forgot PIN" warns before it leaves, and can be given up on both sides', async ({
  page,
  person,
}) => {
  await page.goto('/sign-in');
  await person.openSession(page);
  await page.goto('/plan');
  await setPin(page);
  await closed(page);

  await press(page, page.getByTestId('lock-forgot'));
  const question = page.getByRole('alertdialog');
  await expect(question).toBeVisible();
  await expect(page.getByTestId('reset-stay')).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(question).toHaveCount(0);
  await expect(page.getByTestId('lock-forgot')).toBeFocused();

  await page.keyboard.press('Enter');
  await press(page, page.getByTestId('reset-start'));
  await page.waitForURL((url) => url.pathname === '/sign-in');
  expect(new URL(page.url()).searchParams.has('reset')).toBe(true);
  await press(page, page.getByTestId('keep-pin'));
  await expect(page.getByTestId('pin-kept')).toBeVisible();
  const query = new URL(page.url()).searchParams;
  expect([query.has('reset'), query.get('redirect')]).toEqual([false, '/plan']);
});

/** The letter as it came, from the mailbox of the local stack. */
async function letterTo(auth: string, email: string) {
  const box = auth.replace(/:\d+$/, ':54324');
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

test('an ordinary sign-in takes the forgotten PIN off, sends what waited, and asks for no new one', async ({
  page,
  person,
  environment,
  followMagicLink,
  whileOffline,
}) => {
  const account = await person.createAccount('Forgotten');
  const balances = `/accounts/${account.id}/balances`;
  const rows = async () => (await (await person.api('GET', balances)).json()).length;
  const before = await rows();
  // In the page, not on the network: WebKit cannot route a page's requests apart from its worker's.
  await page.addInitScript((url) => {
    const fetch = window.fetch.bind(window);
    window.fetch = async (input, init) => {
      if (input === url && init?.method === 'POST')
        while (!localStorage.getItem('send')) await new Promise((r) => setTimeout(r, 20));
      return fetch(input, init);
    };
  }, environment.api + balances);
  await page.goto('/sign-in');
  await person.openSession(page);
  await page.goto(`/accounts/${account.id}`);
  await expect(page.getByTestId('account-card')).toContainText('734');
  await whileOffline(async () => {
    await page.getByTestId('account-record').click();
    await page.locator('[data-slot="quick-action-amount"] input').fill('17');
    await page.locator('[data-slot="quick-action-confirm"]').click();
    await expect(page.getByTestId('balance-form')).toBeHidden();
    await expect(page.getByTestId('account-card')).toContainText('17');
    await page.waitForTimeout(1500); // Longer than the second within which the cache is saved.
  });
  await setPin(page);
  await closed(page);

  await page.getByTestId('lock-forgot').click();
  await page.getByTestId('reset-start').click();
  await page.waitForURL((url) => url.pathname === '/sign-in');
  await expect(page.getByTestId('parked')).toBeVisible();
  await page.locator('#email').fill(person.email);
  await page.locator('form button[type="submit"]').click();
  await expect(page.locator('#email')).toHaveCount(0);
  await followMagicLink(await letterTo(environment.auth, person.email));

  await expect(page.getByTestId('reset-done')).toBeVisible();
  await expect(lockScreen(page)).toHaveCount(0);
  expect(await rows()).toBe(before);
  await page.evaluate(() => localStorage.setItem('send', 'now'));
  await expect.poll(rows, { timeout: 15_000 }).toBe(before + 1);

  await page.getByTestId('reset-later').click();
  await expect(page.getByTestId('reset-done')).toHaveCount(0);
  await page.goto('/settings/lock');
  await expect(page.getByTestId('pin-setup')).toBeVisible();
  await expect(lockScreen(page)).toHaveCount(0);
});

/** What does not fit, or is smaller than a finger. Empty is right. */
const faults = (page: Page) =>
  page.evaluate(() => {
    const found: string[] = [];
    // A button takes its new size over a transition, and until it ends measures as before.
    const still = new CSSStyleSheet();
    still.replaceSync('* { transition: none !important }');
    document.adoptedStyleSheets = [still];
    const root = document.querySelector('[data-slot="lock-screen"]') ?? document.documentElement;
    if (root.scrollWidth > root.clientWidth) found.push('scrolls sideways');
    const scope = document.querySelector('[data-slot="lock-screen"] main, main')!;
    for (const el of scope.querySelectorAll('button, a, input, h1, h2, p, label')) {
      const box = el.getBoundingClientRect();
      if (!box.width || el.closest('.sr-only')) continue;
      const name = el.getAttribute('data-testid') ?? el.tagName;
      if (box.left < -0.5 || box.right > innerWidth + 0.5) found.push(`${name} leaves the page`);
      if (el.matches('button') && el.scrollWidth > el.clientWidth + 1) found.push(`${name} is cut`);
      if (el.matches('button, a, input') && box.height < 43.5)
        found.push(`${name} is ${box.height} high`);
    }
    return found;
  });

for (const locale of ['ru', 'en'])
  test(`the lock screen and its settings fit any width and large text, in ${locale}`, async ({
    page,
    person,
  }) => {
    await person.api('GET', '/me');
    await person.api('PATCH', '/me', { locale });
    await page.goto('/sign-in');
    await person.openSession(page);
    const wrong: string[] = [];
    let looked = 0;
    async function look(name: string) {
      for (const text of ['100%', '200%'])
        for (const width of [320, 390, 1440]) {
          await page.setViewportSize({ width, height: 844 });
          await page.evaluate((size) => (document.documentElement.style.fontSize = size), text);
          for (const fault of await faults(page)) wrong.push(`${name} ${width} ${text}: ${fault}`);
          looked++;
        }
      await page.evaluate(() => (document.documentElement.style.fontSize = ''));
    }
    await page.goto('/settings/lock');
    await expect(page.getByTestId('pin-setup')).toBeVisible();
    await page.getByTestId('lock-enable').click();
    await look('off, with its refusal');
    await setPin(page);
    await closed(page);
    await look('closed');
    // What an iPhone's keyboard leaves of the window.
    await page.setViewportSize({ width: 390, height: 330 });
    const field = lockScreen(page).locator('[data-slot="pin-field"] input');
    await field.scrollIntoViewIfNeeded();
    await expect(field).toBeInViewport({ ratio: 1 });
    await lockScreen(page).locator('[data-slot="pin-field"] input').fill('000000');
    await expect(lockScreen(page).getByRole('alert')).toBeVisible();
    await look('wrong');
    await lockScreen(page).locator('[data-slot="pin-field"] input').fill(PIN);
    await expect(page.getByTestId('lock-now')).toBeVisible();
    for (const name of ['device', 'change', 'off']) {
      await row(page, name).click();
      await expect(row(page, name)).toHaveAttribute('aria-expanded', 'true');
      await look(name);
    }
    expect(looked).toBe(36);
    expect(wrong).toEqual([]);
  });
