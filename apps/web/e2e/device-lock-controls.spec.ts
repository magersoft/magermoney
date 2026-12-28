import type { Locator, Page } from '@playwright/test';
import { expect, test } from './fixtures/local';
import { client, createTrackedLocalUser, signIn, storageState } from './support/demo-user';
import { chunksWith, closed, deviceLock, lockScreen, PIN, setPin } from './support/device-lock';
import { letterTo } from './support/mailbox';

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

test.describe('while the file that checks the PIN is on its way', () => {
  // A file the worker has asked for cannot be held in WebKit.
  test.use({ serviceWorkers: 'block' });

  test('the PIN is not left without a word, and opens the screen once the file is there', async ({
    page,
    person,
    otherTab,
    context,
  }) => {
    await page.goto('/sign-in');
    await person.openSession(page);
    await page.goto('/settings');
    await setPin(page);
    await closed(page);

    let release!: () => void;
    const released = new Promise<void>((resolve) => (release = resolve));
    const [file] = chunksWith('PBKDF2');
    await context.route(`**${file}`, async (route) => {
      await released;
      await route.continue();
    });
    const other = await otherTab('/settings');
    await open(other, PIN);
    await expect(lockScreen(other).getByRole('status')).toBeVisible();
    await expect(other.getByTestId('lock-cancel')).toBeVisible();
    release();
    await expect(lockScreen(other)).toHaveCount(0);
  });
});

test('"Forgot PIN" warns before it leaves, and given up on either side it leaves the lock', async ({
  page,
  person,
  environment,
  followMagicLink,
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
  // Also from the page that waits for a letter: the way to ask for another one comes back.
  await page.locator('#email').fill(person.email);
  // Auth sends one letter a second to a person, and the session of this test took one.
  await expect(async () => {
    await page.locator('form button[type="submit"]').click({ timeout: 1000 });
    await expect(page.locator('#email')).toHaveCount(0, { timeout: 1000 });
  }).toPass();
  const letter = await letterTo(environment.auth, person.email);
  await press(page, page.getByTestId('keep-pin'));
  await expect(page.locator('#email')).toBeVisible();
  await expect(page.getByTestId('pin-kept')).toBeVisible();
  const query = new URL(page.url()).searchParams;
  expect([query.has('reset'), query.get('redirect')]).toEqual([false, '/plan']);
  // The letter is still a way in, and no longer a way past the PIN.
  await followMagicLink(letter);
  await page.waitForURL((url) => url.pathname === '/plan');
  await open(page, PIN);
  await expect(lockScreen(page)).toHaveCount(0);
});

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

test('someone else who signs in after "Forgot PIN" starts on their own Home, and the lock waits for its owner', async ({
  page,
  person,
  environment,
  followMagicLink,
}) => {
  const account = await person.createAccount('Not theirs');
  const admin = client('E2E_SUPABASE_SERVICE_ROLE_KEY');
  const { user: other, cleanup } = await createTrackedLocalUser(
    admin,
    process.env.E2E_EMAIL_PREFIX ?? 'task-121-',
  );
  try {
    await page.goto('/sign-in');
    await person.openSession(page);
    await page.goto(`/accounts/${account.id}`);
    await expect(page.getByTestId('account-card')).toBeVisible();
    await setPin(page);
    await closed(page);
    await page.getByTestId('lock-forgot').click();
    await page.getByTestId('reset-start').click();
    await page.waitForURL((url) => url.pathname === '/sign-in');
    await page.locator('#email').fill(other.email);
    await page.locator('form button[type="submit"]').click();
    await expect(page.locator('#email')).toHaveCount(0);
    await followMagicLink(await letterTo(environment.auth, other.email));
    await page.waitForURL((url) => url.pathname !== '/auth/callback');
    // They have nothing yet, so their Home asks its first questions, and it is Home behind them.
    await expect(page).toHaveURL(/\/start\/currencies$/);
    await page.getByTestId('first-run-skip').click();
    await expect(page).toHaveURL(/\/$/);
    await expect(page.getByTestId('home-hide-amounts')).toBeVisible();

    const [back] = storageState(await signIn(admin, person.id, person.email)).origins[0]!
      .localStorage;
    await page.evaluate(({ name, value }) => localStorage.setItem(name, value), back!);
    await page.goto(`/accounts/${account.id}`);
    await closed(page);
    expect(await deviceLock(page, 'unlock', PIN)).toBe('ok');
    await expect(page.getByTestId('account-card')).toContainText(account.name);
  } finally {
    await cleanup();
  }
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
    for (const el of scope.querySelectorAll('button, a, input, summary, h1, h2, p, label')) {
      const box = el.getBoundingClientRect();
      if (!box.width || el.closest('.sr-only')) continue;
      const name = el.getAttribute('data-testid') ?? el.tagName;
      if (box.left < -0.5 || box.right > innerWidth + 0.5) found.push(`${name} leaves the page`);
      if (el.matches('button') && el.scrollWidth > el.clientWidth + 1) found.push(`${name} is cut`);
      if (el.matches('button, a, input, summary') && box.height < 43.5)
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
    await page.getByTestId('pin-more').locator('summary').click();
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

/** How much of it a person sees, from 0 to 1: under the bar, over the tabs, inside the window. */
const inSight = (page: Page, target: Locator) =>
  target.evaluate((el) => {
    const { top, bottom, height } = el.getBoundingClientRect();
    const bar = document.querySelector('header')!.getBoundingClientRect().bottom;
    const tabs = [...document.querySelectorAll('nav')]
      .map((nav) => nav.getBoundingClientRect())
      .filter((box) => box.height && box.top > innerHeight / 2);
    const end = Math.min(innerHeight, ...tabs.map((box) => box.top));
    return (
      Math.round((100 * Math.max(0, Math.min(bottom, end) - Math.max(top, bar))) / height) / 100
    );
  });

for (const [width, height] of [
  [390, 664],
  [320, 568],
])
  test(`what came of a change is in sight on a phone of ${width}×${height}`, async ({
    page,
    person,
  }) => {
    await page.setViewportSize({ width: width!, height: height! });
    await page.goto('/sign-in');
    await person.openSession(page);
    await page.goto('/settings/lock');
    await fields(page).first().fill(PIN);
    await fields(page).nth(1).fill(PIN);
    await page.getByTestId('lock-enable').click();
    await open(page, PIN);
    await expect(notice(page)).toBeFocused();
    await expect.poll(() => inSight(page, notice(page))).toBe(1);

    await row(page, 'change').click();
    for (const [at, digits] of [PIN, NEXT, NEXT].entries()) await fields(page).nth(at).fill(digits);
    await page.getByTestId('lock-change').click();
    await open(page, NEXT);
    await expect(notice(page)).toBeFocused();
    await expect.poll(() => inSight(page, notice(page))).toBe(1);

    await row(page, 'off').click();
    await fields(page).first().fill(NEXT);
    await page.getByTestId('lock-confirm').click();
    await expect(notice(page)).toBeFocused();
    await expect.poll(() => inSight(page, notice(page))).toBe(1);
  });

test('the fields for a PIN stand on the first screen of a phone', async ({ page, person }) => {
  await page.goto('/sign-in');
  await person.openSession(page);
  await page.goto('/settings/lock');
  await expect(fields(page)).toHaveCount(2);
  await page.setViewportSize({ width: 390, height: 664 });
  for (const field of [0, 1]) expect(await inSight(page, fields(page).nth(field))).toBe(1);
  // The smallest one has room for the first.
  await page.setViewportSize({ width: 320, height: 568 });
  expect(await inSight(page, fields(page).first())).toBe(1);
});

test('the rest about the PIN opens from the keyboard, before the fields', async ({
  page,
  person,
}) => {
  await page.goto('/sign-in');
  await person.openSession(page);
  await page.goto('/settings/lock');
  const rest = page.getByTestId('pin-more');
  await expect(rest.getByRole('listitem').first()).toBeHidden();
  await press(page, rest.locator('summary'));
  await expect(rest.getByRole('listitem')).toHaveCount(4);
  await expect(rest.getByRole('listitem').last()).toBeVisible();
  await tabTo(page, fields(page).first());
});
