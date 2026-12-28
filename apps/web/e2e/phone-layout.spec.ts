import type { Page } from '@playwright/test';
import { monthBack } from './support/sheet-months';
import { journalEdges } from './support/journal-edges';
import { SystemClock } from '@magermoney/domain';
import { expect, test } from './fixtures/local';
import { client, fillDemo } from './support/demo-user';
import type { AccountDto, BudgetDto, IncomeSourceDto, RateDto } from '@magermoney/contracts';

test.use({ hasTouch: true, reducedMotion: 'reduce', serviceWorkers: 'block' });

/** A page can fit and still hide half a name behind an ellipsis. Measure
 * every line against the viewport, its control and each clipping ancestor.
 * Return counts only, never the text of the person's rows. */
function lines() {
  const page = document.querySelector('main')!;
  const walker = document.createTreeWalker(page, NodeFilter.SHOW_TEXT);
  const range = document.createRange();
  let checked = 0;
  let clipped = 0;
  while (walker.nextNode()) {
    const node = walker.currentNode;
    const element = node.parentElement!;
    if (
      !node.textContent?.trim() ||
      element.closest('svg, .sr-only, .max-md\\:sr-only') ||
      !element.checkVisibility()
    )
      continue;
    let left = 0;
    let right = innerWidth;
    for (let box: HTMLElement | null = element; box; box = box.parentElement) {
      if (box.dataset.slot === 'donut-centre') {
        // The horizontal padding reserves the ring itself.
        const rect = box.getBoundingClientRect();
        left = Math.max(left, rect.left + parseFloat(getComputedStyle(box).paddingLeft));
        right = Math.min(right, rect.right - parseFloat(getComputedStyle(box).paddingRight));
      }
      if (
        getComputedStyle(box).overflowX === 'visible' &&
        !box.matches('a, button, li, [data-amount], .shadow-card')
      )
        continue;
      const rect = box.getBoundingClientRect();
      left = Math.max(left, rect.left);
      right = Math.min(right, rect.right);
    }
    range.selectNodeContents(node);
    for (const rect of range.getClientRects()) {
      if (!rect.width) continue;
      checked++;
      if (rect.left < left - 1 || rect.right > right + 1) clipped++;
    }
  }
  // A line break may move a group of digits, never the sign, currency or fraction alone.
  let detached = 0;
  for (const amount of page.querySelectorAll('[data-slot=amount-lockup]')) {
    if (!amount.checkVisibility()) continue;
    const integer = amount.querySelector('[data-slot=amount-integer]')!;
    const rows = Array.from(integer.getClientRects()).filter((rect) => rect.width > 0);
    for (const slot of ['sign', 'lead', 'fraction', 'code']) {
      const part = amount.querySelector('[data-slot=amount-' + slot + ']');
      if (!part) continue;
      const box = part.getBoundingClientRect();
      const digits = slot === 'lead' || slot === 'sign' ? rows[0] : rows.at(-1);
      if (!digits || !box.width || box.top >= digits.bottom || box.bottom <= digits.top) detached++;
    }
  }
  return { checked, clipped, detached };
}

test('the close is reachable above the pill and every line fits at double text size', async ({
  page,
  person,
  environment,
  whileOffline,
}) => {
  test.setTimeout(90000);
  await fillDemo(client('E2E_SUPABASE_SERVICE_ROLE_KEY'), await person.session());
  // One old balance with a name long enough for two lines and a stale display rate.
  await page.route(environment.api + '/accounts', async (route) => {
    const response = await route.fetch();
    const json: AccountDto[] = await response.json();
    const today = new SystemClock().today();
    for (const account of json) {
      account.balanceDeclaredAt = today + 'T09:00:00Z';
      // Only a budget needs BTC, the first of the four quotes from the same day.
      if (account.currency === 'BTC') account.archivedAt = '2020-01-01T10:00:00Z';
    }
    json[0] = {
      ...json[0]!,
      name: 'Накопительный счёт на отпуск',
      balanceDeclaredAt: '2020-01-01T10:00:00Z',
    };
    await route.fulfill({ response, json });
  });
  await page.route(environment.api + '/budgets', async (route) => {
    const response = await route.fetch();
    const json: BudgetDto[] = await response.json();
    Object.assign(json[0]!, { currency: 'BTC', monthlyLimit: '0.0001' });
    json[1]!.currency = 'KZT';
    await route.fulfill({ response, json });
  });
  await page.route(environment.api + '/rates', async (route) => {
    const response = await route.fetch();
    const json: RateDto[] = await response.json();
    await route.fulfill({ response, json: json.map((rate) => ({ ...rate, date: '2020-01-01' })) });
  });
  // Independent of whether today is before the first scheduled payout.
  await page.route(environment.api + '/income-sources', async (route) => {
    const response = await route.fetch();
    const json: IncomeSourceDto[] = await response.json();
    await route.fulfill({ response, json: json.map((source) => ({ ...source, payDays: [] })) });
  });
  await page.goto('/');
  await person.openSession(page);
  for (const width of [320, 390]) {
    await page.setViewportSize({ width, height: width === 320 ? 568 : 844 });
    await page.goto('/');
    const link = page.getByTestId('dash-close-reminder');
    await expect(link).toHaveAttribute('data-state', 'ready');
    await expect(page.getByTestId('dash-rate-note')).toHaveAttribute('data-stale', 'true');
    await expect(page.getByTestId('dash-rate-note')).toContainText('BTC');
    await expect(page.getByTestId('old-balances')).toBeVisible();
    await expect(page.getByTestId('dash-since')).toBeVisible();
    await page.evaluate(() => document.fonts.ready);
    expect(
      await page
        .getByTestId('old-balances')
        .locator('span')
        .first()
        .evaluate((el) => el.clientHeight / parseFloat(getComputedStyle(el).lineHeight)),
    ).toBeGreaterThanOrEqual(2);
    const reading = page.getByTestId('history-reading');
    expect((await reading.boundingBox())!.y).toBeLessThan((await link.boundingBox())!.y);
    await tapClose();
    for (const [path, id] of [
      ['/close', 'close-account-'],
      ['/close', 'close-submit'],
      ['/settings/rates', 'rate-row-KZT'],
      ['/transfers', 'transfer-'],
      ['/plan', 'source-row-'],
      ['/plan?tab=expenses', 'expense-row-'],
      ['/plan?tab=budgets', 'budget-row-'],
    ] as const) {
      await page.goto(path);
      if (id === 'close-submit') await page.getByTestId('close-next').click();
      await expect(page.locator(`[data-testid^="${id}"]`).first()).toBeVisible();
      if (path.startsWith('/plan')) {
        const note = page.locator('main a[href="/settings/rates"][data-stale=true]');
        await expect(note).toHaveCount(1);
        await expect(note).toContainText('BTC, EUR, KZT, RUB');
      }
      if (path === '/settings/rates') {
        for (const code of ['BTC', 'EUR', 'KZT', 'RUB'])
          await expect(page.getByTestId('rate-row-' + code)).toBeVisible();
        await expect(page.getByTestId('rate-row-KZT')).toContainText('EUR');
      }
      await page.evaluate(async () => {
        document.documentElement.style.fontSize = '200%';
        await document.fonts.ready;
      });
      const report = await page.evaluate(lines);
      expect(report.checked).toBeGreaterThan(5);
      expect.soft(report.clipped, id).toBe(0);
    }
  }

  async function tapClose() {
    const link = page.getByTestId('dash-close-reminder');
    const point = await link.evaluate((el) => {
      const r = el.getBoundingClientRect();
      const x = r.left + r.width / 2,
        y = r.top + r.height / 2;
      const upperEdge = Math.min(
        ...['quick-add', 'nav-pill'].map(
          (id) => document.querySelector('[data-testid="' + id + '"]')!.getBoundingClientRect().top,
        ),
      );
      return {
        x,
        y,
        hit:
          r.top >= 0 &&
          r.bottom <= upperEdge &&
          r.left >= 0 &&
          r.right <= innerWidth &&
          scrollY === 0 &&
          el.contains(document.elementFromPoint(x, y)),
      };
    });
    expect(point.hit).toBe(true);
    await page.touchscreen.tap(point.x, point.y);
    await expect(page.getByTestId('close-next')).toBeVisible();
  }
  await page.setViewportSize({ width: 320, height: 568 });
  await page.goto('/');
  await expect(page.getByTestId('dash-close-reminder')).toBeVisible();
  await page.route(environment.api + '/accounts/*/balances', (route) =>
    route.request().method() === 'POST'
      ? route.fulfill({
          status: 409,
          headers: { 'access-control-allow-origin': '*' },
          json: { code: 'refused', message: '' },
        })
      : route.fallback(),
  );
  await whileOffline(async () => {
    await page.getByTestId('quick-add').press('Enter');
    await page.getByTestId('segment-balance').click();
    await page.locator('[data-testid^="balance-pick-"]').last().click();
    await page.locator('[data-slot=quick-action-amount] input').fill('151');
    await page.locator('[data-slot=quick-action-confirm]').click();
    await expect(page.locator('[data-slot=quick-action-confirm]')).toHaveCount(0);
  });
  await expect(page.getByTestId('unsaved-notice')).toBeVisible({ timeout: 20000 });
  await expect(page.locator('[data-sonner-toast]')).toHaveCount(0);
  await expect(page.getByTestId('dash-rate-note')).toHaveAttribute('data-stale', 'true');
  await expect(page.getByTestId('dash-rate-note')).toContainText('BTC');
  await expect(page.getByTestId('old-balances')).toBeVisible();
  for (const [width, height] of [
    [360, 640],
    [390, 844],
    [320, 568],
  ] as const) {
    await page.setViewportSize({ width, height });
    await page.evaluate(() => scrollTo(0, 0));
    // The page changes the order a frame after the width, so all four are read in one frame.
    const order = () =>
      page.evaluate(() => {
        const ids = ['history-reading', 'dash-close-reminder', 'old-balances', 'dash-rate-note'];
        const boxes = ids.map((id) => {
          const { top, bottom } = document
            .querySelector('[data-testid="' + id + '"]')!
            .getBoundingClientRect();
          return { id, top, bottom };
        });
        boxes.sort((a, b) => a.top - b.top);
        return {
          ids: boxes.map(({ id }) => id),
          apart: boxes.every(({ top }, i) => i === 0 || boxes[i - 1]!.bottom <= top),
        };
      });
    const [first, second] =
      width === 320
        ? ['dash-close-reminder', 'history-reading']
        : ['history-reading', 'dash-close-reminder'];
    await expect
      .poll(order)
      .toEqual({ ids: [first, second, 'old-balances', 'dash-rate-note'], apart: true });
  }
  await tapClose();
});

test('large journal amounts, both names and the whole action fit their own cards', async ({
  page,
  person,
  environment,
}) => {
  test.setTimeout(60000);
  await fillDemo(client('E2E_SUPABASE_SERVICE_ROLE_KEY'), await person.session());
  const accounts: AccountDto[] = await (await person.api('GET', '/accounts')).json();
  const sources: IncomeSourceDto[] = await (await person.api('GET', '/income-sources')).json();
  const path = '/plan/income/' + sources.find((s) => s.isPrimary)!.id;
  const { state, rub, btc, long } = await journalEdges(page, environment.api, accounts);
  await page.goto('/sign-in');
  await person.openSession(page);
  for (const [url, selector] of [
    ['/transfers', '[data-slot=transaction-row]'],
    [path, '[data-testid^=inflow-row-]'],
    ['/close', '[data-testid="close-account-' + btc + '"]'],
    ['/accounts', '[data-testid=account-row-own]'],
    ['/accounts/' + rub, '[data-testid=account-day-total]'],
    [path, '[data-testid=source-delete]'],
  ] as const) {
    const empty = selector.includes('source-delete');
    if (empty) state.inflows = 'empty';
    await page.goto(url);
    const row = page.locator(selector).first();
    await expect(row).toBeVisible();
    if (!empty) await expect(row.locator('[data-slot=amount-integer]').first()).toBeVisible();
    if (url === path && !empty) {
      await expect(row.locator('.money')).toContainText('€');
      await expect(row).toHaveAccessibleName(/\$/);
    }
    const transfers = url === '/transfers';
    if (transfers || url === '/close')
      await expect(row.locator('[data-slot=amount-fraction]').first()).toHaveText(',12345678');
    if (transfers) {
      await expect(row).toHaveAccessibleName(new RegExp(long + ' → Долгосрочный вклад'));
      await expect(row.locator('[data-slot=amount-sign]')).toHaveText(['−', '+']);
      await expect(row.locator('[data-slot=amount-lead]')).toHaveText(['BTC', '¥']);
      await expect(row.locator('[data-slot=amount-fraction]')).toHaveCount(1);
      await expect(row.locator('[data-slot=amount-integer]')).toHaveText([
        '123 456 789',
        '1 234 567 890 123',
      ]);
    }
    for (const width of transfers ? [320, 390, 1440] : [320, 390]) {
      await page.setViewportSize({ width, height: 844 });
      for (const size of transfers ? [100, 200] : [200]) {
        await page.evaluate((zoom) => {
          document.documentElement.style.fontSize = zoom + '%';
        }, size);
        // The account can finish mounting after the viewport changes. Wait for
        // the requested type size and the new container widths, including on WebKit.
        await expect
          .poll(() => page.evaluate(() => getComputedStyle(document.documentElement).fontSize))
          .toBe(size === 200 ? '32px' : '16px');
        await page.evaluate(() => document.fonts.ready);
        await expect
          .poll(() => page.evaluate(lines), { message: selector + ' ' + width + ' ' + size })
          .toMatchObject({
            checked: expect.any(Number),
            clipped: 0,
            detached: 0,
          });
        expect((await page.evaluate(lines)).checked).toBeGreaterThan(2);
        // For one frame after a new width WebKit on Linux counts the empty list of toasts too.
        await expect
          .poll(() => page.evaluate(() => document.documentElement.scrollWidth))
          .toBeLessThanOrEqual(width);
        if (empty) expect.soft((await row.boundingBox())!.width).toBeLessThanOrEqual(width);
      }
    }
    if (transfers) {
      const same = page.locator(selector).nth(1);
      await expect
        .soft(same)
        .toHaveAccessibleName(/Гранит.*1234.*→.*Гранит.*5678/, { timeout: 500 });
      await expect
        .soft(page.locator(selector).nth(2))
        .toHaveAccessibleName(/Гранит.*→.*Лазурь/, { timeout: 500 });
      await same.press('Enter');
      await expect(page.getByTestId('transfer-form')).toBeVisible();
      await expect
        .soft(page.getByTestId('transfer-from').locator('[aria-hidden=true]').first())
        .toContainText(/Гранит.*1234/, { timeout: 500 });
      await expect
        .soft(page.getByTestId('transfer-to').locator('[aria-hidden=true]').first())
        .toContainText(/Гранит.*5678/, { timeout: 500 });
    }
  }
});

test('the account legend keeps both JPY amounts and labels inside their buttons at 200%', async ({
  page,
  person,
  environment,
}) => {
  await fillDemo(client('E2E_SUPABASE_SERVICE_ROLE_KEY'), await person.session());
  const accounts: AccountDto[] = await (await person.api('GET', '/accounts')).json();
  const { yen } = await journalEdges(page, environment.api, accounts);
  await page.goto('/sign-in');
  await person.openSession(page);
  await page.goto('/accounts/' + yen);
  const chips = page.locator('[data-slot=donut-legend-chip]');
  await expect(chips).toHaveCount(2);
  await expect(chips).toContainText(['Поступление', 'Перевод']);
  await expect(chips.locator('[data-slot=amount-lead]')).toHaveText(['¥', '¥']);
  await expect(chips.locator('[data-slot=amount-integer]')).toHaveText([
    '2 345 678 901 234',
    '1 111 111 011 111',
  ]);
  await page.evaluate(() => (document.documentElement.style.fontSize = '200%'));
  for (const width of [320, 390]) {
    await page.setViewportSize({ width, height: 844 });
    await page.evaluate(() => document.fonts.ready);
    await expect(chips.first().locator('[data-slot=amount-integer]')).toHaveCSS(
      'font-size',
      '28px',
    );
    await page.evaluate(
      () =>
        new Promise<void>((done) =>
          requestAnimationFrame(() => requestAnimationFrame(() => done())),
        ),
    );
    const report = await page.evaluate(lines);
    expect(report.checked).toBeGreaterThan(5);
    expect.soft(report.clipped, 'legend ' + width).toBe(0);
    expect.soft(report.detached, 'legend ' + width).toBe(0);
    expect.soft(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width);
  }
});

test('settings returns to the selected group and the link used to leave it', async ({
  page,
  person,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/sign-in');
  await person.openSession(page);
  await page.goto('/settings');
  for (const [group, link] of [
    ['money', 'currencies'],
    ['security', 'lock'],
  ] as const) {
    const button = page.locator('[aria-controls=settings-' + group + ']');
    await button.press('Enter');
    await expect(button).toHaveAttribute('aria-current', 'true');
    const target = page.getByTestId('settings-' + link);
    await target.click();
    await page.waitForURL('**/settings/' + link);
    if (group === 'security') await page.getByTestId('nav-back').click();
    else await page.goBack();
    await expect(page.getByTestId('settings-avatar')).toBeAttached();
    await expect.soft(button).toHaveAttribute('aria-current', 'true', { timeout: 1500 });
    await expect.soft(target).toBeFocused({ timeout: 1500 });
  }
});

for (const [fault, source] of [
  ['failed', false],
  ['missing', true],
  ['inflows', true],
] as const)
  test(
    'the journal explains a missing list and retries: ' + fault,
    async ({ page, person, environment }) => {
      await fillDemo(client('E2E_SUPABASE_SERVICE_ROLE_KEY'), await person.session());
      const accounts: AccountDto[] = await (await person.api('GET', '/accounts')).json();
      const sources: IncomeSourceDto[] = await (await person.api('GET', '/income-sources')).json();
      const path = '/plan/income/' + sources.find((s) => s.isPrimary)!.id;
      const { state } = await journalEdges(page, environment.api, accounts);
      await page.goto('/sign-in');
      await person.openSession(page);
      const url = source ? path : '/transfers';
      if (fault === 'inflows') state.inflows = 'failed';
      else state.accounts = fault;
      await page.goto(url);
      const retry = page.getByRole('button', { name: 'Повторить' });
      await expect(retry).toBeVisible({ timeout: 10000 });
      if (fault === 'inflows') await expect(page.getByTestId('source-delete')).toHaveCount(0);
      else await expect(page.getByText('Счета не загрузились')).toBeVisible();
      state.accounts = 'ok';
      state.inflows = 'ok';
      await retry.click();
      await expect(page.locator('[data-slot=transaction-row]').first()).toContainText(
        'Долгосрочный вклад',
      );
      await expect(retry).toHaveCount(0);
    },
  );

/** Let ResizeObserver and the resulting layout finish, including on a loaded page. */
async function phone(page: Page, width: number, text: number) {
  await page.setViewportSize({ width, height: width === 320 ? 568 : 844 });
  await page.evaluate(async (size) => {
    document.documentElement.style.fontSize = size + '%';
    await document.fonts.ready;
    await new Promise<void>((done) =>
      requestAnimationFrame(() => requestAnimationFrame(() => done())),
    );
  }, text);
}

test('the full Home fits its height budget before the rest of the events open', async ({
  page,
  person,
}) => {
  await fillDemo(client('E2E_SUPABASE_SERVICE_ROLE_KEY'), await person.session());
  await page.goto('/sign-in');
  await person.openSession(page);
  await page.goto('/');
  const rows = page.locator('[data-testid^="dash-upcoming-day-"] [data-slot=transaction-row]');
  const more = page.getByTestId('dash-upcoming-more');
  await expect(rows).toHaveCount(4);
  await expect(more).toBeVisible();
  for (const id of [
    'dash-close-reminder',
    'history-currencies',
    'dash-available',
    'dash-accounts',
    'dash-stat-income',
    'dash-stat-saved',
    'dash-plan',
  ])
    await expect(page.getByTestId(id)).toBeVisible();
  for (const [width, budget] of [
    [390, 1900],
    [320, 2054],
  ] as const) {
    await phone(page, width, 100);
    const sizes = await page.evaluate(() => ({
      height: document.documentElement.scrollHeight,
      bottom: parseFloat(getComputedStyle(document.querySelector('main')!).paddingBottom),
      smallest: Math.min(
        ...Array.from(document.querySelectorAll('main a, main button'))
          .filter((el) => el.checkVisibility() && !el.closest('.sr-only'))
          .map((el) => {
            const rect = el.getBoundingClientRect();
            return Math.min(rect.width, rect.height);
          }),
      ),
    }));
    expect.soft(sizes.height, 'Home at ' + width).toBeLessThanOrEqual(budget);
    expect.soft(sizes.bottom).toBeGreaterThanOrEqual(112);
    expect.soft(sizes.smallest).toBeGreaterThanOrEqual(44);
  }
  await more.tap();
  await expect(rows.nth(4)).toBeVisible();
});

test('the asset total keeps its fraction at double text on arrival and after resizing', async ({
  page,
  person,
}) => {
  await fillDemo(client('E2E_SUPABASE_SERVICE_ROLE_KEY'), await person.session());
  const created = await person.api('POST', '/assets', {
    name: 'Trailer',
    currency: 'EUR',
    countsInTotal: true,
  });
  const { id } = await created.json();
  await person.api('POST', '/assets/' + id + '/valuations', {
    value: '930499.81',
    valuedOn: new SystemClock().today(),
  });
  await page.goto('/sign-in');
  await person.openSession(page);
  const total = page.getByTestId('assets-total');
  for (const initial of [100, 200]) {
    if (initial === 200)
      await page.addInitScript(() => {
        document.addEventListener('readystatechange', () => {
          if (document.readyState === 'interactive')
            document.documentElement.style.fontSize = '200%';
        });
      });
    for (const width of [320, 390]) {
      await page.setViewportSize({ width, height: 844 });
      await page.goto('/goals?tab=assets');
      const fraction = total.locator('[data-slot=amount-fraction]');
      await expect(fraction).toHaveText(',81');
      await expect(fraction).toBeVisible();
      await expect(total.locator('[data-slot=amount-integer]')).toHaveText('930 499');
      await expect(total).toHaveCSS('font-size', initial === 100 ? '16px' : '32px');
      await phone(page, width, 200);
      const edges = await fraction.evaluate((el) => [
        el.getBoundingClientRect().right,
        document.documentElement.scrollWidth,
      ]);
      expect
        .soft(Math.max(...edges), 'asset total ' + width + ' from ' + initial)
        .toBeLessThanOrEqual(width);
    }
  }
});

test('a single column keeps its year at double text on Home and in first steps', async ({
  page,
  person,
}) => {
  await person.createAccount('First');
  await page.goto('/sign-in');
  await person.openSession(page);
  const year = new SystemClock().today().slice(0, 4);
  const tick = page.locator('.relief-tick');
  for (const path of ['/', '/start']) {
    await page.goto(path);
    if (path === '/start') await showAccounts(page);
    for (const width of [320, 390]) {
      await phone(page, width, 100);
      await expect(tick).toHaveText(year);
      await phone(page, width, 200);
      await expect(tick).toHaveCSS('line-height', '28px');
      await expect(tick).toHaveText(year);
      const fits = await tick.evaluate((el) => {
        const host = el.closest('.relief-host')!.getBoundingClientRect();
        const rect = el.getBoundingClientRect();
        return (
          rect.width > 0 &&
          rect.left >= host.left &&
          rect.right <= host.right &&
          rect.bottom <= host.bottom
        );
      });
      expect(fits).toBe(true);
    }
  }
});

test('relief labels follow enlarged text on all five screens', async ({ page, person }) => {
  test.slow();
  await fillDemo(client('E2E_SUPABASE_SERVICE_ROLE_KEY'), await person.session());
  const accounts: AccountDto[] = await (await person.api('GET', '/accounts')).json();
  const linked = accounts.find((account) => account.goalId)!;
  await page.goto('/sign-in');
  await person.openSession(page);
  const ticks = page.locator('.relief-tick');
  for (const path of [
    '/',
    '/accounts/' + linked.id,
    '/goals/' + linked.goalId,
    '/results/' + monthBack(2).key,
    '/start',
  ]) {
    await page.goto(path);
    if (path === '/start') await showAccounts(page);
    await expect(ticks.first()).toHaveCSS('line-height', '14px');
    for (const width of [320, 390]) {
      await phone(page, width, 100);
      await phone(page, width, 200);
      await expect(ticks.first()).toHaveCSS('line-height', '28px');
      const fit = await page.locator('.relief-host').evaluate((element) => {
        const host = element.getBoundingClientRect();
        const labels = Array.from(element.querySelectorAll('.relief-tick'));
        let end = host.left;
        return (
          labels.length > 0 &&
          labels.every((label) => {
            const rect = label.getBoundingClientRect();
            const fits =
              rect.width > 0 &&
              rect.left >= end &&
              rect.right <= host.right &&
              rect.top >= host.top &&
              rect.bottom <= host.bottom;
            end = rect.right + 2;
            return fits;
          })
        );
      });
      expect.soft(fit, path.split('/')[1] + ' ' + width).toBe(true);
    }
  }
});

async function showAccounts(page: Page) {
  await expect(page.getByTestId('step-next')).toBeVisible();
  // The guard ignores a second tap immediately after a step changes.
  await page.waitForTimeout(400);
  await page.getByTestId('step-next').click();
  await expect(page.getByTestId('first-run-accounts-list')).toBeVisible();
}

test('first steps keep every balance and its currency inside the link at double text', async ({
  page,
  person,
}) => {
  await fillDemo(client('E2E_SUPABASE_SERVICE_ROLE_KEY'), await person.session());
  const accounts: AccountDto[] = await (await person.api('GET', '/accounts')).json();
  await page.goto('/sign-in');
  await person.openSession(page);
  await page.goto('/start');
  await phone(page, 320, 200);
  await showAccounts(page);
  for (const width of [320, 390]) {
    await phone(page, width, 200);
    const list = page.getByTestId('first-run-accounts-list');
    await expect(list.locator('[data-slot=amount-lockup]')).toHaveCount(accounts.length);
    await expect(list.locator('[data-slot=amount-code]').filter({ hasText: 'KZT' })).toBeVisible();
    const report = await page.evaluate(lines);
    expect.soft(report.clipped, 'first steps ' + width).toBe(0);
    expect.soft(report.detached).toBe(0);
    expect.soft(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width);
  }
});

for (const locale of ['ru', 'en'] as const) {
  test(`first account actions fit a 320px screen with double text in ${locale}`, async ({
    page,
    person,
  }) => {
    await person.api('PATCH', '/me', { locale });
    await page.setViewportSize({ width: 320, height: 568 });
    await page.goto('/sign-in');
    await person.openSession(page);
    for (const path of ['/accounts', '/goals?tab=results', '/close']) {
      await page.goto(path);
      await expect(page.locator('html')).toHaveAttribute('lang', locale);
      const action = page.locator('main a[href="/accounts/new"]').last();
      await expect(action).toBeVisible();
      await page.evaluate(async () => {
        document.documentElement.style.fontSize = '200%';
        await document.fonts.ready;
      });
      await expect(page.locator('html')).toHaveCSS('font-size', '32px');
      await expect(action).toHaveCSS('white-space', 'normal');
      await expect
        .poll(
          () =>
            action.evaluate((el) => {
              const box = el.getBoundingClientRect();
              return (
                document.documentElement.scrollWidth <= innerWidth &&
                box.left >= 0 &&
                box.right <= innerWidth &&
                el.scrollWidth <= el.clientWidth &&
                el.scrollHeight <= el.clientHeight
              );
            }),
          { message: path },
        )
        .toBe(true);
    }
  });
}
