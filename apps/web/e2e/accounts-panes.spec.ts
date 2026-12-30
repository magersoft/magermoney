import type { Page } from '@playwright/test';
import { SystemClock } from '@magermoney/domain';
import { expect, test, type Person } from './fixtures/local';

/**
 * The accounts and an account beside them, in a real browser
 * (docs/design/direction.md, «Раскладка 1440»): what depends on the width of
 * the window, on where focus is and on the history of the tab.
 */
const WIDE = { width: 1440, height: 900 };
const PHONE = { width: 390, height: 844 };

async function threeAccounts(page: Page, person: Person) {
  await person.api('PATCH', '/me', { defaultCurrency: 'USD' });
  const add = async (name: string, bank: string, currency: string) => {
    const made = await person.api('POST', '/accounts', {
      name,
      bank,
      country: 'PT',
      currency,
      kind: 'bank_account',
      openingBalance: { amount: '734.29' },
    });
    return ((await made.json()) as { id: string }).id;
  };
  const ids = [
    await add('First pocket', 'Provider one', 'USD'),
    await add('Second pocket', 'Provider two', 'EUR'),
    await add('Third pocket', 'Provider two', 'USD'),
  ];
  await page.goto('/sign-in');
  await person.openSession(page);
  return ids;
}

const list = (page: Page) => page.getByTestId('accounts-list');
const card = (page: Page) => page.getByTestId('account-card');
const row = (page: Page, id: string) => page.getByTestId(`account-row-${id}`);
const overflow = (page: Page) =>
  page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);

/** What can be stood on inside the screen, by what it is called and where it leads. */
const stops = (page: Page) =>
  page
    .locator('main')
    .locator('a[href], button')
    .evaluateAll((all) =>
      all
        .filter((el) => el.checkVisibility())
        .map((el) => el.getAttribute('href') ?? el.getAttribute('data-testid') ?? el.textContent),
    );

test('a wide window keeps the list beside the account that is chosen in it', async ({
  page,
  person,
}) => {
  await page.setViewportSize(WIDE);
  const [, second, third] = (await threeAccounts(page, person)) as [string, string, string];
  await page.goto('/accounts');

  // Nothing chosen: the first of the list is open, and the address is still the list's.
  await expect(card(page)).toBeVisible();
  await expect(list(page)).toBeVisible();
  await expect(page).toHaveURL(/\/accounts$/);
  await expect(page.locator('main [aria-current="true"]')).toHaveCount(1);
  await expect(page.locator('main h1')).toHaveCount(1);
  expect(await page.locator('main canvas').count()).toBeLessThanOrEqual(1);

  // Chosen from the keyboard: focus goes to the account's name, the list does not go anywhere.
  await row(page, second).focus();
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(new RegExp(`/accounts/${second}$`));
  await expect(card(page)).toContainText('Second pocket');
  await expect(row(page, second)).toHaveAttribute('aria-current', 'true');
  await expect(page.locator('main h1')).toHaveText(/Second pocket/);
  await expect(page.locator('main h1')).toBeFocused();
  // (From the keyboard again: Safari does not put focus on a link that is clicked.)
  await row(page, third).focus();
  await page.keyboard.press('Enter');
  await expect(card(page)).toContainText('Third pocket');
  await expect(page.locator('main [data-slot="relief-stage"]')).toHaveCount(1);
  expect(await page.locator('main canvas').count()).toBeLessThanOrEqual(1);
  const all = await stops(page);
  expect(all.length).toBeGreaterThan(3);
  expect(all.filter((stop, i) => all.indexOf(stop) !== i)).toEqual([]);

  // Back by one step at a time, and focus is on the line the person left by.
  await page.goBack();
  await expect(card(page)).toContainText('Second pocket');
  await expect(row(page, third)).toBeFocused();
  await page.goBack();
  await expect(page).toHaveURL(/\/accounts$/);
  await expect(row(page, second)).toBeFocused();
  await expect(list(page)).toBeVisible();
});

test('a direct link and a change of width keep the account that is open', async ({
  page,
  person,
}) => {
  await page.setViewportSize(WIDE);
  const [first, second] = (await threeAccounts(page, person)) as [string, string, string];
  await page.goto(`/accounts/${second}`);
  await expect(card(page)).toContainText('Second pocket');
  await expect(row(page, second)).toHaveAttribute('aria-current', 'true');

  // The window gets narrow with a sheet open and something typed in it.
  await page.getByTestId('account-record').click();
  const amount = page.getByRole('dialog').getByRole('textbox').first();
  await amount.fill('41');
  await page.setViewportSize(PHONE);
  await expect(list(page)).toHaveCount(0);
  await expect(amount).toHaveValue('41');
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(card(page)).toContainText('Second pocket');
  await expect(page).toHaveURL(new RegExp(`/accounts/${second}$`));

  // Closing it on the phone leads to the list, and the list alone.
  await page.getByTestId('nav-back').click();
  await expect(page).toHaveURL(/\/accounts$/);
  await expect(list(page)).toBeVisible();
  await expect(card(page)).toHaveCount(0);

  // And wide again: the two of them, the first open.
  await page.setViewportSize(WIDE);
  await expect(card(page)).toBeVisible();
  await expect(row(page, first)).toBeVisible();
  await expect(page.locator('main [aria-current="true"]')).toHaveCount(1);
});

test('neither the list nor an account leaves the screen at any width', async ({ page, person }) => {
  const [, second] = (await threeAccounts(page, person)) as [string, string, string];
  for (const path of ['/accounts', `/accounts/${second}`]) {
    await page.setViewportSize(PHONE);
    await page.goto(path);
    await expect(path === '/accounts' ? list(page) : card(page)).toBeVisible();
    for (const width of [320, 390, 768, 1024, 1440]) {
      await page.setViewportSize({ width, height: 800 });
      await expect(list(page)).toHaveCount(width >= 1024 || path === '/accounts' ? 1 : 0);
      await expect(card(page)).toHaveCount(width >= 1024 || path !== '/accounts' ? 1 : 0);
      expect(await overflow(page), `${path} at ${width}`).toBe(0);
    }
  }
});

/** Three accounts in dollars, so that a bound of 500 leaves out the first one of the list. */
async function byAmount(page: Page, person: Person, more = 0) {
  await page.setViewportSize(WIDE);
  await person.api('PATCH', '/me', { defaultCurrency: 'USD' });
  const ids: string[] = [];
  const amounts = ['600', '900', '100', ...Array.from({ length: more }, () => '5')];
  for (const [i, amount] of amounts.entries()) {
    const made = await person.api('POST', '/accounts', {
      name: `Pocket ${i + 1}`,
      bank: `Provider ${i + 1}`,
      country: 'PT',
      currency: 'USD',
      kind: 'bank_account',
      openingBalance: { amount },
    });
    ids.push(((await made.json()) as { id: string }).id);
  }
  await page.goto('/sign-in');
  await person.openSession(page);
  await page.goto('/accounts');
  await expect(card(page)).toContainText('Pocket 1');
  return ids as [string, string, string, ...string[]];
}
const amountField = (page: Page) => page.locator('[data-slot="quick-action-amount"] input');
async function typeAmount(page: Page, amount: string, sheet: 'record' | 'transfer' = 'record') {
  await page.getByTestId(`account-${sheet}`).click();
  await amountField(page).fill(amount);
}
async function atLeast(page: Page, min: string) {
  await page.getByTestId('accounts-filter-open').click();
  await page.getByTestId('filter-min').locator('input').fill(min);
  await page.getByTestId('filter-apply').click();
  await expect(page.getByTestId('accounts-filter-sheet')).toHaveCount(0);
}
/** The person comes back to the window, and it asks the server again. */
async function comeBack(page: Page) {
  const heard = page.waitForResponse(
    (r) => new URL(r.url()).pathname === '/accounts' && r.request().method() === 'GET',
  );
  await page.evaluate(() => {
    /* More than a minute later: a younger answer is not asked for again. */
    const now = Date.now;
    Date.now = () => now.call(Date) + 61_000;
    document.dispatchEvent(new Event('visibilitychange', { bubbles: true }));
  });
  await heard;
}
const save = (page: Page) => page.locator('[data-slot="quick-action-confirm"]').click();
/** Focus is on something of the screen: neither lost to the page nor to the whole of its main part. */
const focusStands = (page: Page) =>
  expect
    .poll(() =>
      page.evaluate(() => /^(BODY|MAIN)$/.test(document.activeElement?.tagName ?? 'BODY')),
    )
    .toBe(false);

for (const sheet of ['record', 'transfer'] as const)
  test(`an account archived on another device keeps the ${sheet} sheet and the amount in it`, async ({
    page,
    person,
  }) => {
    const [first] = await byAmount(page, person);
    await typeAmount(page, '4321', sheet);
    await person.api('POST', `/accounts/${first}/archive`);
    await comeBack(page);
    await expect(row(page, first)).toHaveCount(1);
    await expect(page.locator('#archived-accounts')).toHaveCount(1);
    await expect(amountField(page)).toHaveValue(/^4\s?321$/);
    await expect(card(page)).toContainText('Pocket 1');
  });

test('an account deleted on another device keeps the amount and says that it is gone', async ({
  page,
  person,
}) => {
  const [first] = await byAmount(page, person);
  await typeAmount(page, '4321');
  await person.api('DELETE', `/accounts/${first}`);
  await comeBack(page);
  await expect(page.locator('[data-slot="quick-action-footer"]')).toContainText(
    'Счёт удалён, записать остаток некуда. Сумма останется здесь, пока не закроете окно.',
  );
  await expect(amountField(page)).toHaveValue(/^4\s?321$/);
  await page.keyboard.press('Escape');
  await expect(card(page)).toContainText('Pocket 2');
  await focusStands(page);
});

test.describe('with the refusal made up by the test', () => {
  // WebKit does not show `page.route` what a page under a worker sends, so the
  // server would take the balance instead.
  test.use({ serviceWorkers: 'block' });

  test('a refused balance keeps the sheet, and a written one keeps the account and the focus', async ({
    page,
    person,
  }) => {
    const [first, second] = await byAmount(page, person);
    await atLeast(page, '500');
    const balances = new RegExp(`/accounts/${first}/balances$`);
    let refuse = () => {};
    const asked = new Promise<void>((done) => (refuse = done));
    await page.route(balances, async (route) => {
      if (route.request().method() !== 'POST') return route.fallback();
      await asked;
      await route.fulfill({
        status: 422,
        headers: { 'access-control-allow-origin': '*' },
        json: { code: 'validation_failed', message: '' },
      });
    });
    await typeAmount(page, '43');
    await save(page);
    // Written ahead of the answer, the amount is under the bound: the account leaves the list.
    await expect(row(page, first)).toHaveCount(0);
    refuse();
    await expect(row(page, first)).toHaveCount(1);
    await expect(amountField(page)).toHaveValue('43');
    await expect(card(page)).toContainText('Pocket 1');

    await page.unroute(balances);
    await save(page);
    await expect(page.getByRole('dialog')).toHaveCount(0);
    await expect(row(page, first)).toHaveCount(0);
    await expect(row(page, second)).toHaveCount(1);
    await expect(card(page)).toContainText('Pocket 1');
    await expect(card(page)).toContainText('43');
    await expect(page.getByTestId('account-record')).toBeFocused();
  });
});

test('amounts hidden in another tab give back the sheet and what was typed', async ({
  page,
  person,
  otherTab,
}) => {
  await byAmount(page, person);
  await atLeast(page, '700');
  await typeAmount(page, '4321');
  const other = await otherTab('/');
  const eye = other.getByTestId('home-hide-amounts');
  await eye.click();
  await expect(eye).toHaveAttribute('aria-pressed', 'true');
  await expect(amountField(page)).toHaveCount(0);
  await expect(page.getByTestId('balance-form')).toBeVisible();
  // A reveal belongs to its own tab, so it is asked for where the typing was.
  await page.locator('[data-slot="quick-action-amount"] [data-slot="hidden-field"]').click();
  await page.getByTestId('reveal-amounts').getByRole('button', { name: 'Показать' }).click();
  await expect(amountField(page)).toHaveValue(/^4\s?321$/);
  await expect(card(page)).toContainText('Pocket 1');
});

test('a first balance gives focus back, and the plus stays while an account is chosen', async ({
  page,
  person,
}) => {
  await page.setViewportSize(WIDE);
  await person.api('PATCH', '/me', { defaultCurrency: 'USD' });
  const made = await person.api('POST', '/accounts', {
    name: 'Never written',
    bank: 'Provider',
    country: 'PT',
    currency: 'USD',
    kind: 'cash',
  });
  const { id } = (await made.json()) as { id: string };
  await page.goto('/sign-in');
  await person.openSession(page);
  await page.goto('/accounts');
  await expect(page.getByTestId('fab')).toBeVisible();
  await expect(page.getByTestId('accounts-unwritten')).toBeVisible();
  await row(page, id).click();
  await expect(page).toHaveURL(new RegExp(`/accounts/${id}$`));
  await expect(page.getByTestId('fab')).toBeVisible();

  // The button of the empty journal goes with the first entry.
  await page.getByTestId('account-no-history').getByRole('button').click();
  await amountField(page).fill('12');
  await save(page);
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(page.getByTestId('account-no-history')).toHaveCount(0);
  await expect(page.getByTestId('account-record')).toBeFocused();
  await expect(page.getByTestId('accounts-unwritten')).toHaveCount(0);
});

test('a direct link brings the account into the view of a long list', async ({ page, person }) => {
  await byAmount(page, person, 9);
  const end = list(page).getByRole('link').last();
  await expect(end).not.toBeInViewport();
  const last = (await end.getAttribute('href'))!.split('/').pop()!;
  await page.goto(`/accounts/${last}`);
  await expect(card(page)).toBeVisible();
  await expect(row(page, last)).toBeInViewport({ ratio: 1 });
  expect(await page.evaluate(() => scrollY)).toBe(0);
});

test('a link to the archive shows what is in it, and moves nothing else', async ({
  page,
  person,
}) => {
  const [, , third] = (await threeAccounts(page, person)) as [string, string, string];
  await person.api('POST', `/accounts/${third}/archive`);
  for (const size of [WIDE, PHONE]) {
    /* Too low a window for the whole list. */
    await page.setViewportSize({ ...size, height: 420 });
    await page.goto('/accounts?archive=open');
    await expect(row(page, third)).toBeInViewport({ ratio: 1 });
    await expect(page.getByRole('button', { name: 'Скрыть архив' })).toBeInViewport({ ratio: 1 });
    if (size === WIDE) expect(await page.evaluate(() => scrollY)).toBe(0);
  }
});

async function manyAccounts(page: Page, person: Person) {
  await person.api('PATCH', '/me', { defaultCurrency: 'USD' });
  for (const [i, amount] of ['60', '30', '10', '1', '1', '1', '1'].entries()) {
    await person.api('POST', '/accounts', {
      name: 'Account ' + i,
      bank: 'Bank ' + i,
      country: 'PT',
      currency: 'USD',
      kind: 'bank_account',
      sortOrder: i,
      openingBalance: { amount },
    });
  }
  await page.goto('/sign-in');
  await person.openSession(page);
  await page.setViewportSize(PHONE);
  await page.goto('/');
}

test('the strip and bank slider each have one stop and take the reader to the account', async ({
  page,
  person,
}) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await manyAccounts(page, person);
  const strip = page.getByTestId('dash-strip');
  const all = page.getByTestId('dash-card-all');
  await expect(strip.locator('a[tabindex="0"]')).toHaveCount(1);
  await strip.locator('a').first().press('End');
  await expect(all).toBeFocused();
  await expect(all).toBeInViewport({ ratio: 1 });
  await all.press('ArrowLeft');
  await expect(page.getByTestId('dash-card').last()).toBeFocused();
  await page.keyboard.press('Home');
  await expect(page.getByTestId('dash-card').first()).toBeFocused();
  await page.keyboard.press('End');
  await page.keyboard.press('Enter');
  const slider = page.getByRole('slider', { name: 'Доли банков' });
  await expect(slider).toHaveAttribute('aria-valuemax', '4');
  // The neutral segment uses the secondary ink, not the faint surface behind controls.
  const ink = await page.getByTestId('accounts-count').evaluate((el) => getComputedStyle(el).color);
  const line = page.locator('[role=slider] + button');
  await expect.soft(slider.locator(':scope > span').last()).toHaveCSS('background-color', ink);
  await expect.soft(line.locator('svg')).toHaveCSS('color', ink);
  await slider.press('End');
  await expect(slider).toHaveAttribute('aria-valuetext', /Остальные .4./);
  await expect.soft(line.locator(':scope > span').first()).toHaveCSS('background-color', ink);
  const others = page.getByRole('button', { name: /Остальные/ });
  await others.click();
  await expect(others).toHaveAttribute('aria-expanded', 'true');
  await page.getByRole('button', { name: /Bank 6/ }).click();
  await expect(page.getByRole('heading', { name: /Bank 6/ })).toBeFocused();
  await slider.press('Home');
  await expect(others).toHaveCount(0);
  await slider.press('ArrowRight');
  await expect(slider).toHaveAttribute('aria-valuetext', /Bank 1/);
  await page.keyboard.press('Escape');
  await expect(page.getByRole('button', { name: /Больше всего: Bank 0/ })).toBeVisible();
  expect(await overflow(page)).toBe(0);
});

test.describe('One finger over the accounts', () => {
  test.use({
    hasTouch: true,
    // Mobile WebKit cannot receive Playwright wheel events.
    isMobile: async ({ browserName }, use) => use(browserName === 'chromium'),
    reducedMotion: 'reduce',
  });

  test('the wrapped rate keeps a full line below the account count and a separate tap target', async ({
    page,
    person,
  }) => {
    await threeAccounts(page, person);
    await person.api('PUT', '/rates/manual', {
      base: 'EUR',
      date: new SystemClock().today(),
      value: '1.12',
    });
    await person.api('POST', '/accounts', {
      name: 'Earlier',
      bank: 'Provider one',
      currency: 'USD',
      country: 'PT',
      kind: 'bank_account',
      openingBalance: { amount: '5', recordedAt: '2020-01-01T00:00:00Z' },
    });
    await page.setViewportSize({ width: 360, height: 844 });
    await page.goto('/accounts');
    const note = page.getByTestId('accounts-rate-note');
    const update = page.getByTestId('old-balances');
    await expect(note).toBeVisible();
    await expect(update).toBeVisible();
    for (const size of [100, 200]) {
      // Read the three boxes in one frame, after font loading and the resize observers.
      await page.evaluate((n) => (document.documentElement.style.fontSize = n + '%'), size);
      await expect(note).toHaveCSS('line-height', size === 200 ? '40px' : '20px');
      const bounds = await note.evaluate(async (link) => {
        await document.fonts.ready;
        await new Promise<void>((done) =>
          requestAnimationFrame(() => requestAnimationFrame(() => done())),
        );
        const count = document
          .querySelector('[data-testid=accounts-count]')!
          .getBoundingClientRect();
        const next = document.querySelector('[data-testid=old-balances]')!.getBoundingClientRect();
        const text = link.querySelector('span')!.getBoundingClientRect();
        const box = link.getBoundingClientRect();
        return {
          height: box.height,
          gap: next.top - box.bottom,
          line: count.height,
          step: text.top - count.top,
        };
      });
      expect(bounds.height).toBeGreaterThanOrEqual(43.9);
      expect(bounds.gap).toBeGreaterThanOrEqual(0);
      if (size === 200) {
        expect(bounds.line).toBe(40);
        expect(bounds.step).toBeGreaterThanOrEqual(bounds.line);
      }
    }
  });

  test('vertical gestures leave the strip and the slider to scroll the page', async ({
    page,
    person,
    browserName,
  }) => {
    await manyAccounts(page, person);
    await page.setViewportSize({ width: 360, height: 640 });
    const strip = page.getByTestId('dash-strip');
    await expect(strip).toBeVisible();
    const cdp = browserName === 'chromium' ? await page.context().newCDPSession(page) : null;
    // Catch even a short pull that springs back before touchend is inspected.
    const pull = page.locator('[data-slot=pull-to-refresh]').first();
    const swipe = async (y: number, dx: number, dy: number) => {
      if (!cdp) {
        // WebKit exposes no native touch drag. Check cancellation on the
        // actual target, then measure native scrolling separately by wheel.
        if (dx) {
          const allowed = await page.evaluate((top) => {
            const target = document.elementFromPoint(300, top)!;
            return [2, 12, 45].map((down) => {
              const send = (type: string, clientX: number, clientY: number) =>
                target.dispatchEvent(
                  Object.assign(new Event(type, { bubbles: true, cancelable: true }), {
                    touches: [{ clientX, clientY }],
                  }),
                );
              send('touchstart', 300, top);
              const moved = send('touchmove', 120, top + down);
              send('touchend', 120, top + down);
              return moved;
            });
          }, y);
          expect(allowed).toEqual([true, true, true]);
        }
        await page.mouse.move(120, y);
        await page.mouse.wheel(-dx, -dy);
        return;
      }
      const x = dx ? 300 : 120;
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y }] });
      for (let i = 1; i <= 10; i++)
        await cdp.send('Input.dispatchTouchEvent', {
          type: 'touchMove',
          touchPoints: [{ x: x + (dx * i) / 10, y: y + (dy * i) / 10 }],
        });
      if (dx) await expect(pull).toHaveAttribute('data-phase', 'idle');
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    };
    const cardY = async () => (await strip.boundingBox())!.y + 30;
    const drift = cdp ? [2, 12, 45] : [0];
    for (const [i, down] of drift.entries()) {
      // A new document starts each flick without momentum from the previous one.
      if (i) {
        await page.goto('/');
        await expect(strip).toBeVisible();
      }
      expect(await strip.evaluate((el) => el.scrollLeft)).toBe(0);
      await swipe(await cardY(), -180, down);
      await expect.poll(() => strip.evaluate((el) => el.scrollLeft)).toBeGreaterThan(50);
      expect(await page.evaluate(() => scrollY)).toBe(0);
    }
    await swipe(await cardY(), 0, -110);
    await expect.poll(() => page.evaluate(() => scrollY)).toBeGreaterThan(20);

    await page.goto('/accounts');
    const bar = page.getByRole('slider', { name: 'Доли банков' });
    await bar.tap({ position: { x: 10, y: 15 } });
    await expect(bar).toHaveAttribute('aria-valuenow', '1');
    const y = (await bar.boundingBox())!.y + 20;
    await page.mouse.move(30, y);
    await page.mouse.down();
    await page.mouse.move(340, y, { steps: 10 });
    await expect(bar).toHaveAttribute('aria-valuenow', '4');
    await page.mouse.up();
    if (cdp) {
      for (const down of drift) {
        await bar.press('End');
        await swipe(y, -180, down);
        await expect(bar).toHaveAttribute('aria-valuenow', '1');
        expect(await page.evaluate(() => scrollY)).toBe(0);
      }
    } else {
      await swipe(y, -180, 0);
    }
    await swipe(y, 0, -110);
    await expect.poll(() => page.evaluate(() => scrollY)).toBeGreaterThan(20);
    if (cdp) {
      await page.goto('/');
      await expect(strip).toBeVisible();
      await Promise.all([
        page.waitForRequest(
          (req) => req.method() === 'POST' && req.url().endsWith('/rates/refresh'),
        ),
        swipe(await cardY(), 0, 150),
      ]);
      await cdp.detach();
    }
  });
});

for (const provider of ['B', 'Bybit']) {
  test(`the archive holds its colour across the list, sheets, detail, form and offline Home (${provider})`, async ({
    page,
    person,
    whileOffline,
  }) => {
    test.setTimeout(60_000);
    await person.api('PATCH', '/me', { defaultCurrency: 'USD' });
    const daysAgo = new Date();
    daysAgo.setDate(daysAgo.getDate() - 50);
    const add = async (bank: string, name: string, colorway: string | null) => {
      const response = await person.api('POST', '/accounts', {
        name,
        bank,
        country: 'PT',
        currency: 'USD',
        kind: 'bank_account',
        colorway,
        openingBalance: { amount: '1', recordedAt: daysAgo.toISOString() },
      });
      return ((await response.json()) as { id: string }).id;
    };
    const archived = await add('A', 'Past', null);
    const active = await add(provider, 'Daily', null);
    const chosen = await add(provider, 'Trip', 'red');
    if (provider === 'Bybit') await add('Harbour', 'Reserve', null);
    await person.api('POST', '/accounts/' + archived + '/archive');
    await page.goto('/sign-in');
    // Stay here through the install. WebKit can lose a worker if this document leaves too soon.
    await expect
      .poll(() => page.evaluate(() => !!navigator.serviceWorker.controller), { timeout: 28_000 })
      .toBe(true);
    await person.openSession(page);
    await page.goto('/accounts');
    const mark = (id: string) => page.getByTestId(id).locator('[data-slot=account-kind-mark]');
    const bank = provider === 'Bybit' ? /--mm-card-l:\s*0;/ : /--mm-card-hue:\s*335/;
    const red = /--mm-card-hue:\s*29;/;
    const check = async (prefix: string) => {
      await expect(mark(prefix + active)).toHaveAttribute('style', bank);
      await expect(mark(prefix + chosen)).toHaveAttribute('style', red);
    };
    await check('account-row-');
    if (provider === 'Bybit') {
      const slider = page.getByRole('slider', { name: 'Доли банков' });
      await expect(slider).toHaveCSS('column-gap', '2px');
      const section = page.getByTestId('account-provider').filter({ hasText: provider });
      const largest = page.getByRole('button', { name: /Больше всего.*Bybit/ });
      for (const swatch of [
        slider.locator(':scope > span[style*="--mm-card-l: 0;"]'),
        section.locator('h2 span').first(),
        largest.locator(':scope > span').first(),
      ]) {
        await expect(swatch).toHaveCSS('background-color', 'oklch(0 0 0)');
        await expect(swatch).toHaveCSS('background-image', 'none');
      }
      const icon = mark('account-row-' + active);
      await expect(icon).toHaveCSS('background-image', /radial-gradient/);
      await expect(icon.locator('svg')).toHaveCSS('color', 'oklch(1 0 0)');
    }
    await page.getByTestId('old-balances').click();
    await check('old-balance-');
    await page.keyboard.press('Escape');
    await row(page, active).click();
    await expect(card(page)).toHaveAttribute('style', bank);
    await page.goto('/accounts/' + active + '/edit');
    await expect(page.getByTestId('colorway-preview')).toHaveAttribute('style', bank);
    await page.goto('/');
    const daily = page.getByTestId('dash-card').filter({ hasText: 'Daily' });
    const trip = page.getByTestId('dash-card').filter({ hasText: 'Trip' });
    await expect(daily).toHaveAttribute('style', bank);
    await expect(trip).toHaveAttribute('style', red);
    await page.getByTestId('quick-add').click();
    await page.getByTestId('segment-balance').click();
    await check('balance-pick-');
    await whileOffline(async () => {
      await page.reload();
      await expect(daily).toHaveAttribute('style', bank);
      await expect(trip).toHaveAttribute('style', red);
      await daily.click();
      await expect(card(page)).toHaveAttribute('style', bank);
    });
  });
}

test('a narrow black share stays distinct from cash and the rest in both themes', async ({
  page,
  person,
}) => {
  await person.api('PATCH', '/me', { defaultCurrency: 'USD' });
  for (const [i, bank] of ['Bybit', 'Cash', 'Chase', 'Raiffeisen', 'Citi'].entries()) {
    await person.api('POST', '/accounts', {
      name: 'Pocket ' + i,
      bank,
      currency: 'USD',
      country: 'PT',
      kind: i === 1 ? 'cash' : 'crypto_wallet',
      sortOrder: i,
      openingBalance: { amount: ['2', '300', '500', '1', '1'][i] },
    });
  }
  await page.setViewportSize({ width: 320, height: 800 });
  // Keep the account relief in its SVG form, so its actual fill can be read.
  await page.addInitScript(() => {
    Object.defineProperty(window, 'WebGL2RenderingContext', { value: undefined });
  });
  await page.goto('/sign-in');
  await person.openSession(page);
  await page.goto('/accounts');
  const bars = page.getByRole('slider', { name: 'Доли банков' }).locator(':scope > span');
  await expect(bars).toHaveCount(4);
  const black = bars.first();
  await expect(black).toHaveCSS('width', '8px');
  const marks = page.locator('[data-slot=account-kind-mark]');
  await expect(marks).toHaveCount(5);
  for (const colorScheme of ['light', 'dark'] as const) {
    await page.emulateMedia({ colorScheme });
    await expect(black).toHaveCSS('background-color', 'oklch(0 0 0)');
    await expect(bars.nth(1)).toHaveCSS('background-color', /oklch\(0.42 /);
    await expect(bars.last()).toHaveCSS(
      'background-color',
      colorScheme === 'light' ? /oklch\(0.515 / : /oklch\(0.7 /,
    );
    for (const mark of await marks.all()) {
      // The bottom of a repeated gradient used to paint a second stripe under the top border.
      await expect(mark).toHaveCSS('background-repeat', /^(no-repeat, )*no-repeat$/);
      const offsets = await mark.evaluate((el) => {
        const card = el.getBoundingClientRect();
        const icon = el.querySelector('svg')!.getBoundingClientRect();
        return [
          icon.left + icon.right - card.left - card.right,
          icon.top + icon.bottom - card.top - card.bottom,
        ];
      });
      for (const offset of offsets) expect(Math.abs(offset)).toBeLessThan(1);
    }
    if (colorScheme === 'dark') {
      for (const el of [black, marks.first()]) {
        await expect(el).toHaveCSS('border-top-width', '1px');
        await expect(el).toHaveCSS('border-top-color', /oklch\(0.595 /);
      }
    }
  }

  await marks.first().click();
  const fronts = page.locator('[data-slot=relief-stage] g[fill]').first();
  await expect(card(page)).toHaveCSS('border-bottom-width', '1px');
  await expect(card(page)).toHaveCSS('border-bottom-color', /oklch\(0.595 /);
  // Black on a black side leaves no seam. Keep the header black in either theme.
  await expect(card(page)).toHaveCSS('background-color', 'oklch(0 0 0)');
  await expect(fronts).toHaveAttribute('fill', 'oklch(0.7 0 0)');
  await page.emulateMedia({ colorScheme: 'light' });
  await expect(fronts).toHaveAttribute('fill', 'oklch(0.45 0 0)');
  await expect(card(page)).toHaveCSS('background-color', 'oklch(0 0 0)');

  // A pale bank keeps its hue but the light page needs a darker face.
  await page.goto('/accounts');
  await page.getByText('Pocket 3', { exact: true }).click();
  await expect(card(page)).toHaveCSS('background-color', /oklch\(0.9414 /);
  await expect(fronts).toHaveAttribute('fill', /oklch\(0.6 [^ ]+ 105.6\)/);
  await page.emulateMedia({ colorScheme: 'dark' });
  await expect(fronts).toHaveAttribute('fill', 'oklch(0.9414 0.1978 105.6)');
  await page.goto('/start');
  await page.getByTestId('step-next').click();
  const accounts = page.getByTestId('first-run-accounts-list');
  await expect(accounts.locator('[data-slot=account-kind-mark]').first()).toHaveCSS(
    'background-color',
    'oklch(0 0 0)',
  );
});

test('dark blue bank columns keep their hue and stand out without WebGL', async ({
  page,
  person,
}) => {
  await person.api('PATCH', '/me', { defaultCurrency: 'USD' });
  const banks = [
    ['PayPal', 261.42],
    ['Nordea', 264.05],
    ['Capital One', 238.5],
  ] as const;
  for (const [bank] of banks)
    await person.api('POST', '/accounts', {
      name: bank,
      bank,
      currency: 'USD',
      country: 'PT',
      kind: 'bank_account',
      openingBalance: { amount: '100' },
    });
  await page.addInitScript(() =>
    Object.defineProperty(window, 'WebGL2RenderingContext', { value: undefined }),
  );
  await page.emulateMedia({ colorScheme: 'dark' });
  await page.goto('/sign-in');
  await person.openSession(page);
  for (const [name, hue] of banks) {
    await page.goto('/accounts');
    await page
      .locator('[data-testid^="account-row-"] > span:first-child')
      .getByText(name, { exact: true })
      .first()
      .click();
    await expect(page.locator('[data-slot=relief-stage] g[fill]').first()).toHaveAttribute(
      'fill',
      new RegExp('^oklch\\(0.7 .* ' + hue + '\\)$'),
    );
  }
});
