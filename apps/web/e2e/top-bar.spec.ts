import type { Browser, Page } from '@playwright/test';
import { expect, test, type Person } from './fixtures/local';

/**
 * The phone's top bar on every screen, in Chromium and WebKit: three things
 * share one line and only a browser knows how wide a word is. Nothing may lie
 * over anything else, be cut, or be smaller than a finger, at 320, 360 and 390 CSS
 * pixels, in both languages, and with the text twice as large.
 */

const WIDTHS = [320, 390] as const;
/** As long as a name gets: 80 characters. */
const LONG = 'Совместный накопительный счёт на путешествия, ремонт и непредвиденные траты семь';
/** The longest name the bar takes itself. */
const SHORT = 'Накопительный';

const idOf = async (made: Promise<Response>) => ((await (await made).json()) as { id: string }).id;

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
        if (
          el.tagName === 'H2' &&
          el.contains(other) &&
          other.matches('[data-testid=display-currency]')
        )
          continue; // The currency button includes the title itself.
        const b = boxOf(other);
        const apart =
          box.right <= b.left + 0.5 ||
          b.right <= box.left + 0.5 ||
          box.bottom <= b.top + 0.5 ||
          b.bottom <= box.top + 0.5;
        if (!apart) found.push(`${name} lies over ${other.getAttribute('data-testid')}`);
      }
    });
    if (
      parts.filter((el) => el.tagName === 'BUTTON' && !el.matches('[data-testid=display-currency]'))
        .length > 2
    )
      found.push('two actions');
    /* The same title stands under the bar where the bar is narrow: in one of the two places, whole. */
    const under = document.querySelector('[data-testid="page-title-under"]');
    if (under && under.getClientRects().length > 0) {
      const box = boxOf(under);
      if (parts.some((el) => el.tagName === 'H2')) found.push('two titles');
      if (box.left < 0 || box.right > innerWidth || under.scrollWidth > under.clientWidth + 1)
        found.push('the title under the bar is cut');
      if (box.top < edge.bottom) found.push('the title lies under the bar');
    } else if (under && !parts.some((el) => el.tagName === 'H2')) found.push('no title');
    const rem = parseFloat(getComputedStyle(document.documentElement).fontSize);
    if (document.querySelector('[data-testid="form-submit"]')) {
      const heading = under?.getClientRects().length ? under : bar.querySelector('h2');
      if (!heading?.getClientRects().length) return [...found, 'no form title'];
      const size = parseFloat(getComputedStyle(heading).fontSize) / rem;
      if (size < 1 || size > 17 / 16) found.push(`unexpected size for a form title: ${size}rem`);
      if (
        innerWidth === 390 &&
        rem === 16 &&
        heading.textContent === 'Изменить расход' &&
        size !== 17 / 16
      )
        found.push('the expense title stayed small after the window grew');
      // Every word in the twelve form titles fits on its own at these widths.
      const nodes = document.createTreeWalker(heading, NodeFilter.SHOW_TEXT);
      const range = document.createRange();
      for (let node = nodes.nextNode(); node; node = nodes.nextNode()) {
        for (const word of node.textContent!.matchAll(/\S+/gu)) {
          range.setStart(node, word.index);
          range.setEnd(node, word.index + word[0].length);
          if (range.getClientRects().length > 1) found.push(`split word: ${word[0]}`);
        }
      }
    }
    /* Its buttons, or a title of three lines beside them. More would be taken from every screenful. */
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
    await person.api('PATCH', '/me', {
      locale,
      defaultCurrency: 'USD',
      reportingCurrencies: ['USD', 'EUR'],
    });
    const made = async (path: string, body: unknown): Promise<string> =>
      ((await (await person.api('POST', path, body)).json()) as { id: string }).id;
    const [account, goal, asset, source, expense, budget] = await Promise.all([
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
      made('/expenses', {
        name: 'Phone',
        categoryName: 'Home',
        amount: '20',
        currency: 'USD',
        period: 'monthly',
        activeFrom: '2026-01-01',
      }),
      made('/budgets', {
        name: 'Food',
        monthlyLimit: '50',
        currency: 'USD',
        activeFrom: '2026-01-01',
      }),
    ]);
    const screens = [
      '/',
      '/accounts',
      '/accounts/new',
      `/accounts/${account}`,
      `/accounts/${account}/edit`,
      `/assets/${asset}/edit`,
      `/plan/income/${source}/edit`,
      '/transfers',
      '/plan',
      '/plan/income/new',
      `/plan/income/${source}`,
      '/plan/expenses/new',
      `/plan/expenses/${expense}/edit`,
      `/plan/budgets/${budget}/edit`,
      '/assets/new',
      '/goals/new',
      '/plan/budgets/new',
      '/goals',
      '/goals?tab=assets',
      '/plan?tab=expenses',
      '/plan?tab=budgets',
      '/goals?tab=results',
      '/results/income',
      `/goals/${goal}`,
      `/goals/${goal}/edit`,
      `/assets/${asset}`,
      '/close',
      '/settings',
      '/settings/currencies',
      '/settings/rates',
      '/settings/lock',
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
      if (path.endsWith('/edit') || path.endsWith('/new'))
        await expect(page.getByTestId('form-submit')).toBeAttached();
      const switches = [
        '/accounts',
        '/transfers',
        '/plan',
        '/plan?tab=expenses',
        '/plan?tab=budgets',
        '/goals',
        '/goals?tab=assets',
        '/goals?tab=results',
        '/results/income',
        '/close',
        '/settings/rates',
        `/accounts/${account}`,
        `/goals/${goal}`,
        `/assets/${asset}`,
        `/plan/income/${source}`,
      ];
      const trigger = page.getByRole('button', {
        name: locale === 'ru' ? /Валюта показа/ : /Display currency/,
      });
      await expect(trigger, path).toHaveCount(switches.includes(path) ? 1 : 0);
      await fontsCame(page);
      for (const text of ['100%', '200%'])
        for (const width of [320, 360, 390]) {
          await page.setViewportSize({ width, height: 844 });
          await page.evaluate((size) => (document.documentElement.style.fontSize = size), text);
          await page.evaluate(
            () =>
              new Promise<void>((resolve) =>
                requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
              ),
          );
          for (const fault of await faults(page)) wrong.push(`${path} ${width} ${text}: ${fault}`);
          looked += 1;
        }
    }
    expect(looked).toBe(screens.length * 6);
    expect(wrong).toEqual([]);
  });

/*
 * A wide window has the sections in its bar, and with large text they leave no room for
 * the one thing the screen is open for: the menu gives way and the action never does.
 * Asked before any click: `click()` would bring a button from beyond the edge by itself.
 */
for (const locale of ['ru', 'en'])
  test(`keeps the action whole beside the menu of a wide window, in ${locale}`, async ({
    page,
    person,
  }) => {
    test.setTimeout(90_000);
    await person.api('GET', '/me');
    await person.api('PATCH', '/me', {
      locale,
      defaultCurrency: 'USD',
      reportingCurrencies: ['USD', 'EUR'],
    });
    const { id: account } = await person.createAccount(LONG);
    const source = await idOf(
      person.api('POST', '/income-sources', {
        name: LONG,
        grossAmount: '600',
        currency: 'USD',
        payDays: [12],
        activeFrom: '2026-01-01',
      }),
    );
    const screens = [
      { path: '/', form: false },
      { path: '/accounts', form: false },
      { path: `/accounts/${account}`, form: false },
      { path: '/accounts/new', form: true },
      { path: `/accounts/${account}/edit`, form: true },
      { path: '/plan', form: false },
      { path: `/plan/income/${source}`, form: false },
      { path: `/plan/income/${source}/edit`, form: true },
      { path: '/settings', form: false },
    ];
    await page.goto('/sign-in');
    await person.openSession(page);
    const wrong: string[] = [];
    for (const { path, form } of screens) {
      await page.goto(path);
      await expect(page.locator('html')).toHaveAttribute('lang', locale);
      // No placeholders is also what an app that has not been drawn yet has.
      await expect(page.locator('main > *').first()).toBeAttached();
      await expect(page.locator('main [data-slot="skeleton"]')).toHaveCount(0, { timeout: 15_000 });
      if (form) await expect(page.getByTestId('form-submit')).toBeAttached();
      for (const width of [768, 844, 1024])
        for (const text of [100, 108, 150, 175, 200]) {
          await page.setViewportSize({ width, height: 390 });
          await page.evaluate(
            (size) => (document.documentElement.style.fontSize = size),
            `${text}%`,
          );
          const found = await page.evaluate(() => {
            const parts = [
              ...document.querySelector('header')!.querySelectorAll('button, a'),
            ].filter((el) => el.getClientRects().length > 0);
            const boxes = parts.map((el) => el.getBoundingClientRect());
            const bad = parts.flatMap((el, i) => {
              const name = el.getAttribute('data-testid') ?? el.textContent!.trim();
              const { left, right, top, bottom } = boxes[i]!;
              const over = boxes.some(
                (b, j) =>
                  j > i && left < b.right && b.left < right && top < b.bottom && b.top < bottom,
              );
              const hit = document.elementFromPoint((left + right) / 2, (top + bottom) / 2);
              return [
                ...(left < 0 || right > innerWidth ? [`${name} is off the screen`] : []),
                ...(over ? [`${name} lies on another one`] : []),
                ...(hit && el.contains(hit) ? [] : [`${name} cannot be pressed`]),
              ];
            });
            return { bad, links: parts.filter((el) => el.closest('nav')).length };
          });
          const at = `${path} ${width} ${text}%`;
          wrong.push(...found.bad.map((fault) => `${at}: ${fault}`));
          // Only a form may take the sections away: it has a way back to them.
          if ((text === 100 || !form) && found.links !== 5) wrong.push(`${at}: no sections`);
        }
    }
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

/**
 * A font that comes later breaks the lines anew, and that move is not what is
 * measured. Asked once the screen is drawn: `document.fonts.ready` keeps its word
 * for what was wanted before, and WebKit asks for the Latin letters after it.
 */
const fontsCame = (page: Page) =>
  expect
    .poll(() =>
      page.evaluate(
        () =>
          document.fonts.status === 'loaded' &&
          [...document.fonts].every(({ status }) => status === 'loaded' || status === 'unloaded'),
      ),
    )
    .toBe(true);

/** What the server is asked for, held back until the test lets it go, in a browser that kept nothing. */
async function openCold(
  browser: Browser,
  page: Page,
  at: { path: string; hold: RegExp; width: number; text: string },
  run: (cold: Page, answer: () => void) => Promise<void>,
) {
  const context = await browser.newContext({
    storageState: await page.context().storageState(),
    viewport: { width: at.width, height: 844 },
    serviceWorkers: 'block',
  });
  try {
    const cold = await context.newPage();
    let answer!: () => void;
    const held = new Promise<void>((resolve) => (answer = resolve));
    await cold.route(at.hold, async (route) => {
      await held;
      await route.continue();
    });
    await cold.goto(new URL(at.path, page.url()).href);
    await cold.evaluate((size) => (document.documentElement.style.fontSize = size), at.text);
    await run(cold, answer);
  } finally {
    await context.close();
  }
}

const RECORDS = {
  Счёт: {
    hold: /\/accounts$/,
    make: async (person: Person, name: string) =>
      `/accounts/${(await person.createAccount(name)).id}`,
  },
  Цель: {
    hold: /\/goals$/,
    make: async (person: Person, name: string) =>
      `/goals/${await idOf(person.api('POST', '/goals', { name, targetAmount: '1000', currency: 'USD' }))}`,
  },
  Актив: {
    hold: /\/assets$/,
    make: async (person: Person, name: string) =>
      `/assets/${await idOf(person.api('POST', '/assets', { name, currency: 'USD', countsInTotal: true }))}`,
  },
  'Источник дохода': {
    hold: /\/income-sources$/,
    make: async (person: Person, name: string) =>
      `/plan/income/${await idOf(
        person.api('POST', '/income-sources', {
          name,
          currency: 'USD',
          grossAmount: '734.29',
          payDays: [10],
          activeFrom: '2026-01-01',
        }),
      )}`,
  },
};

/* Opened by a link, with nothing kept on the device: the name comes with the data, the place for it is there before. */
for (const [word, { hold, make }] of Object.entries(RECORDS))
  test(`does not move the page when the name arrives in place of «${word}»`, async ({
    browser,
    page,
    person,
  }) => {
    await person.api('PATCH', '/me', {
      defaultCurrency: 'USD',
      reportingCurrencies: ['USD', 'EUR'],
    });
    const made = [
      { name: SHORT, path: await make(person, SHORT) },
      /* What a goal and an asset take, the shortest of the limits. */
      { name: LONG.slice(0, 60), path: await make(person, LONG.slice(0, 60)) },
    ];
    await page.goto('/sign-in');
    await person.openSession(page);
    const tops = (at: Page) =>
      at.evaluate(() => [
        document.querySelector('header')!.getBoundingClientRect().height,
        document.querySelector('main')!.getBoundingClientRect().top,
      ]);

    const moved: string[] = [];
    for (const text of ['100%', '200%'])
      await Promise.all(
        made.flatMap(({ name, path }) =>
          WIDTHS.map((width) =>
            openCold(browser, page, { path, hold, width, text }, async (cold, answer) => {
              await expect(cold.getByTestId('page-title')).toHaveText(word);
              const named = cold.locator('main h1').filter({ hasText: name });
              await expect(named).toHaveCount(0);
              await fontsCame(cold);
              const before = await tops(cold);
              answer();
              await expect(named).toHaveCount(1);
              const after = await tops(cold);
              if (String(before) !== String(after))
                moved.push(`${name.length} letters, ${width}, ${text}: ${before} → ${after}`);
            }),
          ),
        ),
      );
    expect(moved).toEqual([]);
  });

/*
 * The year of an account comes after its card, and what the screen is opened
 * for stands under it: a finger on its way to «Обновить остаток» may not land
 * on another button. How long the month's sums are is known only with them, so
 * large text may take a line more or less, and the middle of the button is
 * still the button.
 */
test('keeps the buttons of an account where they are when its year arrives', async ({
  browser,
  page,
  person,
}) => {
  const written = await person.createAccount('Everyday');
  const debt = await person.api('POST', '/accounts', {
    name: 'Debt',
    bank: 'PWA test provider',
    country: 'PT',
    currency: 'USD',
    kind: 'bank_account',
    openingBalance: { amount: '-1234567.89' },
  });
  const paths = [
    `/accounts/${written.id}`,
    `/accounts/${((await debt.json()) as { id: string }).id}`,
  ];
  await page.goto('/sign-in');
  await person.openSession(page);

  const moved: string[] = [];
  for (const text of ['100%', '200%'])
    await Promise.all(
      paths.flatMap((path, i) =>
        [320, 390, 1440].map((width) =>
          openCold(
            browser,
            page,
            { path, hold: /\/balances(\?|$)/, width, text },
            async (cold, answer) => {
              const button = cold.getByTestId('account-record');
              await expect(cold.getByTestId('account-year-loading')).toBeVisible();
              await fontsCame(cold);
              const top = () => button.evaluate((el) => el.getBoundingClientRect().top + scrollY);
              const { height } = (await button.boundingBox())!;
              const before = await top();
              answer();
              await expect(cold.getByTestId('account-year')).toBeVisible();
              const after = await top();
              if (Math.abs(before - after) > (text === '100%' ? 1 : height / 2))
                moved.push(`${i ? 'debt' : 'plain'}, ${width}, ${text}: ${before} → ${after}`);
            },
          ),
        ),
      ),
    );
  expect(moved).toEqual([]);
});

for (const [name, width] of [
  ['Недвижимость', 375],
  ['Электричество', 360],
  ['Инструменты', 360],
] as const)
  test(`one long asset name keeps automatic hyphenation: ${name} at ${width}`, async ({
    page,
    person,
  }) => {
    const id = await idOf(
      person.api('POST', '/assets', { name, currency: 'USD', countsInTotal: true }),
    );
    await page.setViewportSize({ width, height: 844 });
    await page.goto('/sign-in');
    await person.openSession(page);
    await page.goto('/assets/' + id);
    const heading = page.getByTestId('page-title');
    await expect(heading).toHaveText(name);
    await fontsCame(page);
    await expect(heading).toHaveCSS('hyphens', 'auto');
    expect(await faults(page)).toEqual([]);
  });

test('the expense title keeps its size from the first frame with reduced motion', async ({
  page,
  person,
}) => {
  const id = await idOf(
    person.api('POST', '/expenses', {
      name: 'Internet',
      categoryName: 'Home',
      amount: '25',
      currency: 'USD',
      period: 'monthly',
      activeFrom: '2026-01-01',
    }),
  );
  await page.setViewportSize({ width: 360, height: 844 });
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto('/sign-in');
  await person.openSession(page);
  await page.addInitScript(() => {
    const sample = () => {
      const title = document.querySelector<HTMLElement>('[data-testid="page-title"]');
      if (title?.offsetWidth && title.textContent === 'Изменить расход')
        document.documentElement.dataset.firstTitleSize ??= getComputedStyle(title).fontSize;
      else requestAnimationFrame(sample);
    };
    requestAnimationFrame(sample);
  });
  await page.goto('/plan/expenses/' + id + '/edit');
  await expect(page.getByTestId('form-submit')).toBeVisible();
  await fontsCame(page);
  await expect(page.locator('html')).toHaveAttribute('data-first-title-size', '16px');
  const title = page.getByTestId('page-title');
  await expect(title).toHaveCSS('font-size', '16px');
  await page.setViewportSize({ width: 361, height: 844 });
  await expect(title).toHaveCSS('font-size', '16px');
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(title).toHaveCSS('font-size', '17px');
});

test('display currency under the title keeps the content still while the profile loads', async ({
  browser,
  page,
  person,
}) => {
  await person.api('PATCH', '/me', { defaultCurrency: 'EUR', reportingCurrencies: ['USD', 'EUR'] });
  await page.goto('/sign-in');
  await person.openSession(page);
  for (const text of ['100%', '200%']) {
    await openCold(
      browser,
      page,
      { path: '/plan', hold: /\/me$/, width: 320, text },
      async (cold, answer) => {
        const top = () => cold.locator('main').evaluate((el) => el.getBoundingClientRect().top);
        await expect(
          cold.getByTestId(text === '100%' ? 'page-title' : 'page-title-under'),
        ).toHaveText('План');
        await expect(cold.getByTestId('display-currency')).toHaveCount(0);
        await fontsCame(cold);
        const before = await top();
        answer();
        await expect(cold.getByRole('button', { name: /Валюта показа/ })).toContainText('EUR');
        expect(await top()).toBe(before);
      },
    );
  }
});
