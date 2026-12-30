import type { Page } from '@playwright/test';
import { expect, test } from './fixtures/local';
import { hiddenOnDevice } from './support/privacy';

/**
 * The currencies screen, in Chromium and WebKit: names whole at 320 pixels, a
 * press anywhere on a row being the choice and nothing worse, and what was set
 * still there when the screen is opened again.
 */

/** The longest names the catalogue has for each language, and one nobody quotes. */
const ADDED = ['BAM', 'STN', 'XPF', 'ANG', 'KPW'];
const SHOWN = ['USD', 'EUR', 'BAM'];

/** Rows whose text is cut or leaves the screen, and the page if it scrolls sideways. */
const cut = (page: Page): Promise<string[]> =>
  page.evaluate(() => {
    const found: string[] = [];
    if (document.documentElement.scrollWidth > innerWidth) found.push('the page is too wide');
    const rows = document.querySelectorAll('main li');
    if (rows.length === 0) found.push('no rows');
    for (const row of rows) {
      const card = row.getBoundingClientRect();
      for (const el of row.querySelectorAll('span')) {
        const words = document.createRange();
        words.selectNodeContents(el);
        const box = words.getBoundingClientRect();
        if (el.scrollWidth > el.clientWidth + 1 && getComputedStyle(el).overflow !== 'visible')
          found.push(`${el.textContent} is cut`);
        if (box.right > card.right + 0.5) found.push(`${el.textContent} leaves its row`);
      }
    }
    return found;
  });

/**
 * What a finger gets: the smaller side of both targets of every row, and what
 * is really under the edges of the choice. Middles of the sides rather than
 * corners: those are round, and rounder the larger the text.
 */
const targets = (page: Page) =>
  page.evaluate(() =>
    [...document.querySelectorAll('main li')].map((row) => {
      row.scrollIntoView({ block: 'center' });
      const label = row.querySelector('label')!;
      const more = row.querySelector('button')!;
      const a = label.getBoundingClientRect();
      const b = more.getBoundingClientRect();
      const edges = [
        [a.left + 1, a.top + a.height / 2],
        [a.left + a.width / 2, a.top + 1],
        [a.left + a.width / 2, a.bottom - 1],
        // Next to the menu: just short of it, wherever it begins.
        [Math.min(a.right, b.left) - 1, b.top + b.height / 2],
      ].map(([x, y]) => label.contains(document.elementFromPoint(x!, y!)));
      const onMenu = more.contains(
        document.elementFromPoint(b.left + b.width / 2, b.top + b.height / 2),
      );
      return {
        choice: Math.min(a.width, a.height),
        menu: Math.min(b.width, b.height),
        edges: edges.every(Boolean),
        onMenu,
      };
    }),
  );

for (const locale of ['ru', 'en'])
  test(`shows every name whole, on targets a finger can hit, in ${locale}`, async ({
    page,
    person,
  }) => {
    for (const code of ADDED) await person.api('POST', '/me/currencies', { code });
    await person.api('PATCH', '/me', {
      locale,
      reportingCurrencies: SHOWN,
      defaultCurrency: 'USD',
    });
    await page.setViewportSize({ width: 320, height: 844 });
    await page.goto('/sign-in');
    await person.openSession(page);
    await page.goto('/settings/currencies');
    await expect(page.locator('html')).toHaveAttribute('lang', locale);
    await expect(page.getByTestId('currency-row-KPW')).toBeVisible();

    for (const width of [320, 390])
      for (const text of ['100%', '200%']) {
        await page.setViewportSize({ width, height: 844 });
        await page.evaluate((size) => (document.documentElement.style.fontSize = size), text);
        expect(await cut(page), `${width} ${text}`).toEqual([]);
        const rows = await targets(page);
        expect(rows.length).toBeGreaterThanOrEqual(7);
        for (const row of rows) {
          expect(row.choice).toBeGreaterThanOrEqual(43.5);
          expect(row.menu).toBeGreaterThanOrEqual(43.5);
          expect(row.edges).toBe(true);
          expect(row.onMenu).toBe(true);
        }
      }
  });

test('keeps the choice, the order and the main currency, and never drops one by a slip', async ({
  page,
  person,
}) => {
  test.setTimeout(60_000);
  for (const code of ADDED) await person.api('POST', '/me/currencies', { code });
  await person.api('PATCH', '/me', { reportingCurrencies: SHOWN, defaultCurrency: 'USD' });
  await person.createAccount('PWA test account');
  const removals: string[] = [];
  page.on('request', (r) => {
    if (r.method() === 'DELETE') removals.push(r.url());
  });
  await page.setViewportSize({ width: 320, height: 844 });
  await page.goto('/sign-in');
  await person.openSession(page);
  await page.goto('/settings/currencies');
  const count = page.getByTestId('switch-count');
  const order = () =>
    page
      .locator('[data-testid^="switch-row-"]')
      .evaluateAll((els) => els.map((el) => el.getAttribute('data-testid')!.slice(11)));
  const saved = () =>
    page.waitForResponse((r) => r.request().method() === 'PATCH' && r.url().endsWith('/me'));
  await expect(count).toHaveText('3 из 5');

  // The very edge of the choice, where the cross used to be: it ticks, nothing leaves.
  const choice = page.getByTestId('currency-choice-STN');
  const box = (await choice.boundingBox())!;
  let done = saved();
  await choice.click({ position: { x: box.width - 1, y: box.height / 2 } });
  await done;
  await expect(count).toHaveText('4 из 5');
  await expect(page.getByTestId('switch-row-STN')).toBeVisible();

  // From here the keyboard alone. Space ticks the fifth, and focus goes with the row.
  const xpf = page.getByTestId('switch-toggle-XPF');
  await xpf.focus();
  done = saved();
  await page.keyboard.press('Space');
  await done;
  await expect(count).toHaveText('5 из 5');
  await expect(page.getByTestId('switch-row-XPF')).toBeVisible();
  await expect(xpf).toBeFocused();
  // Five is the most: the rest wait, and the reason is written beside them.
  await expect(page.getByTestId('switch-toggle-ANG')).toBeDisabled();
  await expect(page.getByText('Выбрано пять')).toBeVisible();

  const fromMenu = async (code: string, name: string) => {
    await page.getByTestId(`currency-more-${code}`).focus();
    await page.keyboard.press('Enter');
    const item = page.getByRole('menuitem', { name });
    await expect(item).toBeVisible();
    for (let i = 0; i < 5; i += 1) {
      if (await item.evaluate((el) => el === document.activeElement)) break;
      await page.keyboard.press('ArrowDown');
    }
    await expect(item).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(page.getByRole('menu')).toHaveCount(0);
  };
  done = saved();
  await fromMenu('BAM', 'Переместить выше');
  await done;
  await expect.poll(order).toEqual(['USD', 'BAM', 'EUR', 'STN', 'XPF']);
  await expect(page.getByTestId('currency-more-BAM')).toBeFocused();
  done = saved();
  await fromMenu('BAM', 'Сделать основной');
  await done;
  await expect(page.getByTestId('main-note-BAM')).toBeVisible();
  expect(removals).toEqual([]);

  // A currency an account is kept in stays, and its own row says why.
  await fromMenu('USD', 'Убрать из списка');
  await expect(page.getByTestId('switch-row-USD').getByRole('alert')).toContainText('есть записи');
  // One nothing uses goes, and focus stays in the list.
  await fromMenu('ANG', 'Убрать из списка');
  await expect(page.getByTestId('currency-row-ANG')).toHaveCount(0);
  await expect(page.locator('main li button:focus')).toHaveCount(1);
  expect(removals).toHaveLength(2);

  // One that is shown leaves the switch too: the counter knows, and the next change is not refused.
  await fromMenu('XPF', 'Убрать из списка');
  await expect(count).toHaveText('4 из 5');
  done = saved();
  await fromMenu('STN', 'Поставить первой');
  expect((await done).status()).toBe(200);
  await expect.poll(order).toEqual(['STN', 'USD', 'BAM', 'EUR']);

  // On a slow network three steps in a row all count, and the list never goes back.
  await page.route('**/me', async (route) => {
    await new Promise((resolve) => setTimeout(resolve, 500));
    await route.continue();
  });
  const seen: string[] = [];
  const watching = setInterval(() => void order().then((o) => seen.push(o.join(' '))), 50);
  for (let i = 0; i < 3; i += 1) await fromMenu('STN', 'Переместить ниже');
  await expect
    .poll(async () => (await (await person.api('GET', '/me')).json()) as Record<string, unknown>)
    .toMatchObject({ reportingCurrencies: ['USD', 'BAM', 'EUR', 'STN'] });
  await page.waitForTimeout(1200);
  clearInterval(watching);
  const steps = seen.filter((o, i) => o !== seen[i - 1]);
  expect(steps).toEqual(
    ['STN USD BAM EUR', 'USD STN BAM EUR', 'USD BAM STN EUR', 'USD BAM EUR STN'].slice(
      -steps.length,
    ),
  );
  await page.unroute('**/me');

  await page.goto('/settings');
  await page.goto('/settings/currencies');
  await expect(count).toHaveText('4 из 5');
  expect(await order()).toEqual(['USD', 'BAM', 'EUR', 'STN']);
  await expect(page.getByTestId('main-note-BAM')).toBeVisible();
  await expect(page.getByTestId('currency-row-ANG')).toHaveCount(0);
  const stored = (await (await person.api('GET', '/me')).json()) as Record<string, unknown>;
  expect(stored).toMatchObject({
    reportingCurrencies: ['USD', 'BAM', 'EUR', 'STN'],
    defaultCurrency: 'BAM',
  });
});

/* An archived account is not on «Счета» at first sight, and a deleted goal is nowhere at all. */
test('says exactly where a currency is still used, and lets it go once nothing holds it', async ({
  page,
  person,
}) => {
  await person.api('GET', '/me');
  await person.api('POST', '/me/currencies', { code: 'EUR' });
  const account = await person.createAccount('PWA test account');
  await person.api('POST', `/accounts/${account.id}/archive`);
  const goal = (await (
    await person.api('POST', '/goals', { name: 'Лодка', currency: 'EUR', targetAmount: '6000' })
  ).json()) as { id: string };

  await page.goto('/sign-in');
  await person.openSession(page);
  await page.setViewportSize({ width: 320, height: 844 });
  await page.goto('/settings/currencies');
  const remove = async (code: string) => {
    await page.getByTestId(`currency-more-${code}`).click();
    await page.getByRole('menuitem', { name: 'Убрать из списка' }).click();
  };

  await remove('USD');
  await expect(page.getByTestId('switch-row-USD').getByRole('link')).toHaveText([
    'Счета в архиве: 1',
  ]);
  await remove('EUR');
  const held = page.getByTestId(/^(switch|currency)-row-EUR$/).getByRole('link');
  await expect(held).toHaveText(['Цели: 1']);
  await held.click();
  await expect(page).toHaveURL(/\/goals\?tab=goals$/);
  await expect(page.getByText('Лодка').first()).toBeVisible();

  // What the app calls deleting a goal: the row stays in the database, the currency is free.
  await person.api('PATCH', `/goals/${goal.id}`, { archivedAt: new Date().toISOString() });
  await page.goto('/settings/currencies');
  await remove('EUR');
  await expect(page.getByTestId('currency-more-EUR')).toHaveCount(0);
});

/**
 * The plate under the chosen currency is on the screen, and not only in the
 * document: it lay under its group's own colour for months, and every class was
 * right. The colour is read off the picture, beside the mark and off the text.
 */
for (const colorScheme of ['light', 'dark'] as const)
  test(`the chosen currency stands on a plate of its own, ${colorScheme}`, async ({
    page,
    person,
  }) => {
    await page.emulateMedia({ colorScheme, reducedMotion: 'reduce' });
    await person.api('PATCH', '/me', { reportingCurrencies: ['USD', 'EUR'] });
    await person.createAccount('Main');
    await page.goto('/sign-in');
    await person.openSession(page);
    await page.goto('/');
    const group = page.getByTestId('currency-switch');
    await expect(group).toBeVisible();

    const under = async (pressed: boolean) => {
      const segment = group.locator(`button[aria-pressed="${pressed}"]`);
      const picture = (await segment.screenshot({ animations: 'disabled' })).toString('base64');
      return page.evaluate(async (png) => {
        const image = new Image();
        image.src = `data:image/png;base64,${png}`;
        await image.decode();
        const context = Object.assign(document.createElement('canvas'), {
          width: image.width,
          height: image.height,
        }).getContext('2d')!;
        context.drawImage(image, 0, 0);
        const at = context.getImageData(Math.round(image.width / 2), 4, 1, 1).data;
        return [...at].slice(0, 3);
      }, picture);
    };
    const apart = async () => {
      const [chosen, other] = [await under(true), await under(false)];
      return Math.max(...chosen.map((value, i) => Math.abs(value - other[i]!)));
    };
    expect(await apart()).toBeGreaterThan(8);
    await group.locator('button[aria-pressed="false"]').click();
    expect(await apart()).toBeGreaterThan(8);
  });

test('display currency under the title changes the figures everywhere and remembers the choice offline', async ({
  page,
  person,
  whileOffline,
}) => {
  test.setTimeout(80000);
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.setViewportSize({ width: 390, height: 844 });
  await person.api('POST', '/me/currencies', { code: 'KPW' });
  await person.api('PATCH', '/me', {
    defaultCurrency: 'USD',
    reportingCurrencies: ['USD', 'EUR', 'KPW'],
  });
  const account = await person.createAccount('A long account title for a narrow screen');
  const goal = (await (
    await person.api('POST', '/goals', { name: 'Поездка', currency: 'USD', targetAmount: '1200' })
  ).json()) as { id: string };
  await page.goto('/sign-in');
  await expect
    .poll(() => page.evaluate(() => !!navigator.serviceWorker.controller), { timeout: 28000 })
    .toBe(true);
  await person.openSession(page);
  await page.goto('/accounts');
  const trigger = page.getByRole('button', { name: /Валюта показа/ });
  const choice = (code: string) => page.getByRole('menuitemradio', { name: new RegExp(code) });
  const total = page.getByTestId('capital-total');
  await expect(total).toContainText('734,29');
  await expect(trigger).toHaveAccessibleName(/Счета.*USD.*Сменить валюту/);
  const height = async () => (await page.locator('header').first().boundingBox())!.height;
  const before = await height();
  await trigger.press('Enter');
  await expect(choice('USD')).toHaveAttribute('aria-checked', 'true');
  await expect(choice('EUR')).toContainText(/евро.*По курсу на/i);
  await expect(choice('KPW')).toContainText('нет курса');
  await page.keyboard.press('Escape');
  await expect(trigger).toBeFocused();
  await trigger.press('ArrowDown');
  await expect(choice('USD')).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await expect(choice('EUR')).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(trigger).toBeFocused();
  await expect(trigger).toContainText('EUR');
  await expect(page.locator('[data-slot=announcer]')).toContainText('Валюта показа EUR');
  await expect(total).toContainText('€');
  await expect(total).not.toContainText('734,29');
  expect(await height()).toBe(before);
  await page.goto('/accounts/' + account.id);
  await expect(page.getByTestId('account-equivalent')).toContainText('€');
  await expect(trigger).toContainText('EUR');
  const asset = await (
    await person.api('POST', '/assets', {
      name: 'Пианино',
      currency: 'USD',
      countsInTotal: true,
    })
  ).json();
  await person.api('POST', '/assets/' + asset.id + '/valuations', { value: '825' });
  await page.goto('/assets/' + asset.id);
  const worth = page.getByTestId('asset-equivalent');
  await expect(worth).toContainText('€');
  await trigger.click();
  await choice('USD').click();
  await expect(worth).toHaveCount(0);
  await trigger.click();
  await choice('EUR').click();
  await expect(worth).toContainText('€');
  await expect(page.getByTestId('asset-price')).toContainText('825,00');
  await expect(page.getByRole('listitem').filter({ hasText: '825,00' })).toContainText('$');
  await page.goto('/goals');
  await expect(page.getByTestId('goal-equivalent')).toContainText('€');
  await page.goto('/goals/' + goal.id);
  const equivalent = page.getByTestId('goal-equivalent');
  await expect(equivalent).toContainText('€');
  await trigger.click();
  await choice('KPW').click();
  await expect(equivalent).toContainText('нет курса');
  await whileOffline(async () => {
    await trigger.click();
    await choice('USD').click();
    await expect(trigger).toContainText('USD');
    await expect(equivalent).toHaveCount(0);
    await trigger.click();
    await choice('EUR').click();
    await expect(equivalent).toContainText('€');
  });
  await page.goto('/');
  await expect(page.getByTestId('currency-switch').locator('[aria-pressed=true]')).toContainText(
    'EUR',
  );
  await expect(trigger).toHaveCount(0);
  await page.getByTestId('home-hide-amounts').click();
  await expect(page.getByTestId('home-hide-amounts')).toHaveAttribute('aria-pressed', 'true');
  await expect.poll(() => hiddenOnDevice(page)).toBe(true);
  await page.goto('/goals');
  await expect(page.getByTestId('goal-card-' + goal.id)).toContainText('••••');
  await expect(page.getByTestId('goal-equivalent')).toHaveCount(0);
  await trigger.click();
  await choice('USD').click();
  await expect(page.getByTestId('goal-equivalent')).toHaveCount(0);
  await expect(page.getByTestId('goal-card-' + goal.id)).not.toContainText(/1\s?200/);
});

test('display currency under the title is absent for one currency', async ({ page, person }) => {
  await person.api('PATCH', '/me', { defaultCurrency: 'USD', reportingCurrencies: ['USD'] });
  await page.goto('/sign-in');
  await person.openSession(page);
  await page.goto('/plan');
  await expect(page.getByTestId('page-title')).toHaveText('План');
  await expect(page.getByTestId('display-currency')).toHaveCount(0);
});

test('closing the currency menu keeps the reading position through repeated changes', async ({
  page,
  person,
}) => {
  await page.setViewportSize({ width: 390, height: 640 });
  await person.api('PATCH', '/me', { defaultCurrency: 'EUR', reportingCurrencies: ['EUR', 'RUB'] });
  for (let i = 0; i < 15; i++) await person.createAccount('Pocket ' + i);
  await page.goto('/sign-in');
  await person.openSession(page);
  await page.goto('/accounts');
  const trigger = page.getByRole('button', { name: /Валюта показа/ });
  await expect(trigger).toContainText('EUR');
  await expect(page.getByText('Pocket 14', { exact: true }).first()).toBeVisible();
  await page.evaluate(() => window.scrollTo({ top: 650, behavior: 'instant' }));
  const y = () => page.evaluate(() => scrollY);
  const start = await y();
  expect(start).toBeGreaterThan(300);
  for (const action of ['Escape', 'outside', 'RUB', 'EUR', 'RUB']) {
    // Locator.click scrolls even a sticky title out from under scroll-padding before the click.
    const box = (await trigger.boundingBox())!;
    await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
    await expect(page.getByRole('menu')).toBeVisible();
    expect(await y(), 'opened').toBe(start);
    if (action === 'Escape') await page.keyboard.press('Escape');
    else if (action === 'outside') await page.mouse.click(10, 500);
    else {
      await page.getByRole('menuitemradio', { name: new RegExp(action) }).click();
      await expect(trigger).toContainText(action);
    }
    await expect(page.getByRole('menu')).toHaveCount(0);
    await expect(trigger).toBeFocused();
    expect(await y(), action).toBe(start);
  }
});
