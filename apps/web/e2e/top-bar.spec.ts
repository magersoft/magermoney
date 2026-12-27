import type { Page } from '@playwright/test';
import { expect, test } from './fixtures/local';

/**
 * The phone's top bar on every screen, in Chromium and WebKit: three things
 * share one line and only a browser knows how wide a word is. Nothing may lie
 * over anything else, be cut, or be smaller than a finger, at 320 and 390 CSS
 * pixels, in both languages, and with the text twice as large.
 */

const WIDTHS = [320, 390] as const;
/** As long as a name gets: 80 characters. */
const LONG = 'Совместный накопительный счёт на путешествия, ремонт и непредвиденные траты семь';
/** The longest name the bar takes itself. */
const SHORT = 'Накопительный';

type Fault = string;

/** What is wrong with the bar on the screen now. Empty is right. */
const faults = (page: Page): Promise<Fault[]> =>
  page.evaluate(() => {
    const found: string[] = [];
    const bar = document.querySelector('header')!;
    if (getComputedStyle(bar).display === 'none') return found;
    const edge = bar.getBoundingClientRect();
    const parts = [...bar.querySelectorAll('button, a, h2')].filter(
      (el) => el.getClientRects().length > 0,
    );
    /* A title is as wide as its line allows; what counts is where its words are. */
    const boxOf = (el: Element) => {
      if (el.tagName !== 'H2') return el.getBoundingClientRect();
      const words = document.createRange();
      words.selectNodeContents(el);
      return words.getBoundingClientRect();
    };
    parts.forEach((el, i) => {
      const name = el.getAttribute('data-testid') ?? el.tagName;
      const box = boxOf(el);
      if (el.scrollWidth > el.clientWidth + 1 || el.scrollHeight > el.clientHeight + 1)
        found.push(`${name} is cut`);
      if (box.left < 0 || box.right > innerWidth || box.bottom > edge.bottom)
        found.push(`${name} leaves the bar`);
      // Half a pixel of rounding: 43.99 is 44.
      if (el.tagName !== 'H2' && (box.width < 43.5 || box.height < 43.5))
        found.push(`${name} is ${box.width}x${box.height}`);
      for (const other of parts.slice(i + 1)) {
        const b = boxOf(other);
        const apart =
          box.right <= b.left + 0.5 ||
          b.right <= box.left + 0.5 ||
          box.bottom <= b.top + 0.5 ||
          b.bottom <= box.top + 0.5;
        if (!apart) found.push(`${name} lies over ${other.getAttribute('data-testid')}`);
      }
    });
    if (parts.filter((el) => el.tagName === 'BUTTON').length > 2) found.push('two actions');
    /* The same title stands under the bar where the bar is narrow: in one of the two places, whole. */
    const under = document.querySelector('[data-testid="page-title-under"]');
    if (under && under.getClientRects().length > 0) {
      const box = boxOf(under);
      if (parts.some((el) => el.tagName === 'H2')) found.push('two titles');
      if (box.left < 0 || box.right > innerWidth || under.scrollWidth > under.clientWidth + 1)
        found.push('the title under the bar is cut');
      if (box.top < edge.bottom) found.push('the title lies under the bar');
    } else if (under && !parts.some((el) => el.tagName === 'H2')) found.push('no title');
    /* Its buttons, or a title of three lines beside them. More would be taken from every screenful. */
    const rem = parseFloat(getComputedStyle(document.documentElement).fontSize);
    if (edge.height > 5 * rem) found.push(`the bar is ${edge.height} high`);
    return found;
  });

/* One person for each language: the device keeps the profile for a while, and a change made past it is not seen. */
for (const locale of ['ru', 'en'])
  test(`holds its three parts whole and apart on every screen, in ${locale}`, async ({
    page,
    person,
  }) => {
    test.setTimeout(90_000);
    await person.api('GET', '/me');
    await person.api('PATCH', '/me', { locale });
    const made = async (path: string, body: unknown): Promise<string> =>
      ((await (await person.api('POST', path, body)).json()) as { id: string }).id;
    const [account, goal, asset, source] = await Promise.all([
      person.createAccount(LONG).then((a) => a.id),
      made('/goals', { name: LONG.slice(0, 60), currency: 'USD', targetAmount: '6000' }),
      made('/assets', { name: LONG.slice(0, 60), currency: 'USD', countsInTotal: true }),
      made('/income-sources', {
        name: LONG,
        grossAmount: '600',
        currency: 'USD',
        taxRate: '0',
        commissionRate: '0',
        payDays: [12],
        isPrimary: true,
        activeFrom: '2026-01-01',
      }),
    ]);
    const screens = [
      '/',
      '/accounts',
      '/accounts/new',
      `/accounts/${account}`,
      `/accounts/${account}/edit`,
      '/transfers',
      '/plan',
      '/plan/income/new',
      `/plan/income/${source}`,
      '/plan/expenses/new',
      '/plan/budgets/new',
      '/goals',
      '/goals?tab=results',
      `/goals/${goal}`,
      `/goals/${goal}/edit`,
      `/assets/${asset}`,
      '/close',
      '/settings',
      '/settings/currencies',
      '/settings/rates',
    ];

    await page.goto('/sign-in');
    await person.openSession(page);
    const wrong: string[] = [];
    let looked = 0;
    for (const path of screens) {
      await page.goto(path);
      await expect(page.locator('html')).toHaveAttribute('lang', locale);
      await expect(page.locator('main > *').first()).toBeAttached();
      await expect(page.locator('main [data-slot="skeleton"]')).toHaveCount(0);
      /* A long name of an account, a goal, an asset or a source is written by the screen itself. */
      if (/[0-9a-f-]{36}$/.test(path))
        await expect(page.locator('main h1')).toContainText(LONG.slice(0, 60));
      for (const text of ['100%', '200%'])
        for (const width of WIDTHS) {
          await page.setViewportSize({ width, height: 844 });
          await page.evaluate((size) => (document.documentElement.style.fontSize = size), text);
          for (const fault of await faults(page)) wrong.push(`${path} ${width} ${text}: ${fault}`);
          looked += 1;
        }
    }
    expect(looked).toBe(screens.length * 4);
    expect(wrong).toEqual([]);
  });

test('leads out of settings: back to where they were opened, or home', async ({ page, person }) => {
  await person.createAccount('PWA test account');
  await page.goto('/sign-in');
  await person.openSession(page);
  const path = () => new URL(page.url()).pathname;
  const back = page.getByTestId('nav-back');

  await page.goto('/accounts');
  await page.getByTestId('nav-avatar').click();
  await expect(page.getByTestId('page-title')).toHaveText('Настройки');
  await back.click();
  await expect.poll(path).toBe('/accounts');

  // Opened cold, from the keyboard: a tab of its own has nothing behind the first screen.
  const cold = await page.context().newPage();
  const coldPath = () => new URL(cold.url()).pathname;
  await cold.goto('/settings/rates');
  await cold.getByTestId('nav-back').focus();
  await cold.keyboard.press('Enter');
  await expect.poll(coldPath).toBe('/settings');
  await expect(cold.getByTestId('page-title')).toHaveText('Настройки');
  await cold.getByTestId('nav-back').focus();
  await cold.keyboard.press('Enter');
  await expect.poll(coldPath).toBe('/');

  // A wide window has the sections in its bar and needs no way back from one of them.
  await cold.setViewportSize({ width: 1280, height: 800 });
  await cold.goto('/settings');
  await expect(cold.getByRole('banner').getByRole('link', { name: 'Настройки' })).toBeVisible();
  await expect(cold.getByTestId('nav-back')).toBeHidden();
});

/*
 * A bar that follows the page takes its height from every screenful. With large
 * text only the buttons follow; the title is read once and scrolls away.
 */
test('keeps only the buttons in sight while a page with large text scrolls', async ({
  page,
  person,
}) => {
  await person.createAccount('PWA test account');
  await page.goto('/sign-in');
  await person.openSession(page);
  for (const width of WIDTHS) {
    await page.setViewportSize({ width, height: 568 });
    await page.goto('/accounts/new');
    await expect(page.getByTestId('nav-back')).toBeVisible();
    await page.evaluate(() => (document.documentElement.style.fontSize = '200%'));
    const under = page.getByTestId('page-title-under');
    await expect(under).toBeInViewport();
    await page.evaluate(() => scrollTo(0, 1200));
    await expect(under).not.toBeInViewport();
    await expect(page.getByTestId('nav-back')).toBeInViewport({ ratio: 1 });
    const bar = await page.locator('header').first().boundingBox();
    expect(bar!.y).toBe(0);
    /* One row of buttons, 3.5rem and its line. */
    expect(bar!.height).toBeLessThanOrEqual(113);
  }
});

/* Opened by a link, with nothing kept on the device: the name comes with the data, the place for it is there before. */
test('does not move the page when the name of an account arrives', async ({
  browser,
  page,
  person,
}) => {
  const [short, long] = [await person.createAccount(SHORT), await person.createAccount(LONG)];
  await page.goto('/sign-in');
  await person.openSession(page);
  const storageState = await page.context().storageState();
  const tops = (at: Page) =>
    at.evaluate(() => [
      document.querySelector('header')!.getBoundingClientRect().height,
      document.querySelector('main')!.getBoundingClientRect().top,
    ]);

  const moved = await Promise.all(
    [short, long].flatMap((account) =>
      WIDTHS.flatMap((width) =>
        ['100%', '200%'].map(async (text) => {
          const context = await browser.newContext({
            storageState,
            viewport: { width, height: 844 },
            serviceWorkers: 'block',
          });
          try {
            const cold = await context.newPage();
            let answer!: () => void;
            const held = new Promise<void>((resolve) => (answer = resolve));
            await cold.route(/\/accounts$/, async (route) => {
              await held;
              await route.continue();
            });
            await cold.goto(`${new URL(page.url()).origin}/accounts/${account.id}`);
            await expect(cold.getByTestId('page-title')).toHaveText('Счёт');
            await cold.evaluate((size) => (document.documentElement.style.fontSize = size), text);
            await expect(cold.getByTestId('account-name')).toHaveCount(0);
            const before = await tops(cold);
            answer();
            await expect(cold.getByTestId('account-name')).toHaveText(account.name);
            const after = await tops(cold);
            return String(before) === String(after)
              ? []
              : [`${account.name.length} letters, ${width}, ${text}: ${before} → ${after}`];
          } finally {
            await context.close();
          }
        }),
      ),
    ),
  );
  expect(moved.flat()).toEqual([]);
});
