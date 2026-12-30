import type { Page } from '@playwright/test';
import { monthBack } from './support/sheet-months';
import { journalEdges } from './support/journal-edges';
import { SystemClock } from '@magermoney/domain';
import { expect, test } from './fixtures/local';
import { client, fillDemo } from './support/demo-user';
import { otherPhone } from './support/spends';
import type {
  AccountDto,
  BudgetDto,
  IncomeSourceDto,
  RateDto,
  SpendDto,
} from '@magermoney/contracts';

test.use({ hasTouch: true, reducedMotion: 'reduce', serviceWorkers: 'block' });

/** With less motion every change of style still runs as a transition a frame long, one after
 * another down the tree. A page read right after a new width or type size is then the old one,
 * and a check of 200 % passes on the ordinary type. Without transitions there is no between. */
test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
    const sheet = new CSSStyleSheet();
    sheet.replaceSync('*, ::before, ::after { transition-property: none !important }');
    document.adoptedStyleSheets = [sheet];
  });
});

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

/** The size of the text, with the layout it leads to already in place. */
async function textSize(page: Page, percent: 100 | 200) {
  await page.evaluate(async (size) => {
    document.documentElement.style.fontSize = size + '%';
    await document.fonts.ready;
    // What a ResizeObserver or a media query answers with comes in the frames after.
    await new Promise<void>((done) =>
      requestAnimationFrame(() => requestAnimationFrame(() => done())),
    );
  }, percent);
  await expect(page.locator('html')).toHaveCSS('font-size', percent === 200 ? '32px' : '16px');
}

async function phone(page: Page, width: number, text: 100 | 200, height?: number) {
  await page.setViewportSize({ width, height: height ?? (width === 320 ? 568 : 844) });
  await textSize(page, text);
}

test('the close is reachable above the pill and every line fits at double text size', async ({
  page,
  person,
  environment,
  whileOffline,
}) => {
  test.setTimeout(90000);
  await fillDemo(client('E2E_SUPABASE_SERVICE_ROLE_KEY'), await person.session());
  // A Spend under each kind of page of the Budgets, over the limit and in none.
  const held = (await (await person.api('GET', '/accounts')).json()) as AccountDto[];
  const card = held.find((a) => a.kind === 'card')!;
  const limits = (await (await person.api('GET', '/budgets')).json()) as BudgetDto[];
  const other = otherPhone(person, environment.api, card.id);
  const over = { way: 'counted', currency: card.currency, note: 'Продукты и подарки на праздник' };
  const spends: SpendDto[] = [];
  for (const budgetId of [limits.at(-1)!.id, null])
    spends.push(await other.spend('1234567.89', { ...over, budgetId }));
  // One old balance, which the close asks for, and a stale display rate.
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
  for (const width of [320, 360, 390]) {
    await page.setViewportSize({ width, height: width === 320 ? 568 : width === 360 ? 640 : 844 });
    await page.goto('/');
    const link = page.getByTestId('vessel-action');
    await expect(page.getByTestId('dash-vessel')).toHaveAttribute('data-reason', /close$/);
    await expect(page.getByTestId('dash-rate-note')).toHaveAttribute('data-stale', 'true');
    await expect(page.getByTestId('dash-rate-note')).toContainText('BTC');
    // Closing the month asks for the old balance itself: one thing to do, one way to it.
    await expect(page.getByTestId('dash-close-reminder')).toHaveCount(0);
    await expect(page.getByTestId('old-balances')).toHaveCount(0);
    await page.evaluate(() => document.fonts.ready);
    const reasons = page.getByTestId('dash-since');
    expect((await reasons.boundingBox())!.y).toBeLessThan((await link.boundingBox())!.y);
    await tapClose(width === 320);
    if (width === 360) continue;
    for (const [path, id] of [
      ['/close', 'close-account-'],
      ['/close', 'close-submit'],
      ['/settings/rates', 'rate-row-KZT'],
      ['/transfers', 'transfer-'],
      ['/plan', 'source-row-'],
      ['/plan?tab=expenses', 'expense-row-'],
      ['/plan?tab=budgets', 'budget-row-'],
      [`/plan/budgets/${limits.at(-1)!.id}`, 'spend-row-'],
      ['/plan/budgets/none', 'spend-row-'],
      [`/plan/spends/${spends[0]!.id}/edit`, 'spend-form'],
    ] as const) {
      await page.goto(path);
      if (id === 'close-submit') await page.getByTestId('close-next').click();
      await expect(page.locator(`[data-testid^="${id}"]`).first()).toBeVisible();
      if (/^\/plan(\?|$)/.test(path)) {
        const note = page.locator('main a[href="/settings/rates"][data-stale=true]');
        await expect(note).toHaveCount(1);
        await expect(note).toContainText('BTC, EUR, KZT, RUB');
      }
      if (path === '/settings/rates') {
        for (const code of ['BTC', 'EUR', 'KZT', 'RUB'])
          await expect(page.getByTestId('rate-row-' + code)).toBeVisible();
        await expect(page.getByTestId('rate-row-KZT')).toContainText('EUR');
      }
      await textSize(page, 200);
      const report = await page.evaluate(lines);
      expect(report.checked).toBeGreaterThan(5);
      expect.soft(report.clipped, id).toBe(0);
    }
  }

  async function tapClose(scroll = false) {
    const link = page.getByTestId('vessel-action');
    if (scroll)
      await link.evaluate((el) => el.scrollIntoView({ block: 'center', behavior: 'instant' }));
    const point = await link.evaluate((el, mayScroll) => {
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
          (mayScroll || scrollY === 0) &&
          el.contains(document.elementFromPoint(x, y)),
      };
    }, scroll);
    expect(point.hit).toBe(true);
    await page.touchscreen.tap(point.x, point.y);
    await expect(page.getByTestId('close-next')).toBeVisible();
  }
  await page.setViewportSize({ width: 320, height: 568 });
  await page.goto('/');
  await expect(page.getByTestId('vessel-action')).toBeVisible();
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
  for (const [width, height] of [
    [360, 640],
    [390, 844],
    [320, 568],
  ] as const) {
    await page.setViewportSize({ width, height });
    await page.evaluate(() => scrollTo(0, 0));
    // The same at every width: the total and why, what to do, the vessel, and the rate it is all at.
    const ids = ['dash-since', 'vessel-action', 'vessel', 'dash-rate-note'];
    const order = () =>
      page.evaluate((all) => {
        const boxes = all.map((id) => {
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
      }, ids);
    await expect.poll(order).toEqual({ ids, apart: true });
  }
  // The notice takes priority on short screens. Even there the whole button must be reachable.
  for (const [width, height] of [
    [320, 568],
    [360, 640],
    [390, 844],
  ] as const) {
    await phone(page, width, 100, height);
    await page.evaluate(() => scrollTo(0, 0));
    await expect(page.getByTestId('unsaved-notice')).toBeVisible();
    await tapClose(height < 700);
    if (width !== 390) {
      await page.goBack();
      await expect(page.getByTestId('vessel-action')).toBeVisible();
    }
  }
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
      for (const size of transfers ? ([100, 200] as const) : ([200] as const)) {
        await phone(page, width, size, 844);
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
  for (const width of [320, 390]) {
    await phone(page, width, 200, 844);
    await expect(chips.first().locator('[data-slot=amount-integer]')).toHaveCSS(
      'font-size',
      '28px',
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

/**
 * The demo is the longest Home there is: a month to close, a note on the rate,
 * six currencies in one folded row and three pinned accounts. The usual one keeps
 * within 1900 px at 390 (docs/design/direction.md, «Раскладка»).
 */
test('the full Home fits its height budget', async ({ page, person }) => {
  await fillDemo(client('E2E_SUPABASE_SERVICE_ROLE_KEY'), await person.session());
  await page.goto('/sign-in');
  await person.openSession(page);
  await page.goto('/');
  for (const id of [
    'dash-capital',
    'vessel-action',
    'dash-vessel',
    'dash-rate-note',
    'dash-calendar',
    'dash-saved',
    'dash-accounts',
  ])
    await expect(page.getByTestId(id)).toBeVisible();
  for (const [width, budget, cell] of [
    [390, 2080, 44],
    [320, 2290, 34],
  ] as const) {
    await phone(page, width, 100);
    const sizes = await page.evaluate(() => {
      const least = (picked: Element[]) =>
        Math.min(
          ...picked.flatMap((el) => {
            const { width: w, height: h } = el.getBoundingClientRect();
            return [w, h];
          }),
        );
      const targets = Array.from(document.querySelectorAll('main a, main button')).filter(
        (el) => el.checkVisibility() && !el.closest('.sr-only'),
      );
      // Seven days and six months share the width of the card, and 320 px has no more for each.
      const shared = targets.filter((el) =>
        el.closest('[data-testid^="dash-day-"], [data-testid="dash-saved"] button'),
      );
      // The name of the charges is a word in a line: the area for the finger is its ::before.
      const jump = document.querySelector('.vessel-jump')!;
      const area = getComputedStyle(jump, '::before');
      return {
        height: document.documentElement.scrollHeight,
        bottom: parseFloat(getComputedStyle(document.querySelector('main')!).paddingBottom),
        cells: least(shared),
        jump: Math.max(
          least([jump]),
          area.content === 'none' ? 0 : Math.min(parseFloat(area.width), parseFloat(area.height)),
        ),
        smallest: least(targets.filter((el) => el !== jump && !shared.includes(el))),
      };
    });
    expect.soft(sizes.height, 'Home at ' + width).toBeLessThanOrEqual(budget);
    expect.soft(sizes.bottom).toBeGreaterThanOrEqual(112);
    expect.soft(sizes.smallest).toBeGreaterThanOrEqual(44);
    expect.soft(sizes.jump).toBeGreaterThanOrEqual(44);
    expect.soft(sizes.cells).toBeGreaterThanOrEqual(cell);
  }
});

/** With the month closed the button goes, and its day comes under the reason that is left: the longest card without a fact. */
test('Home with an old balance and nothing to close yet keeps within the same budget', async ({
  page,
  person,
  environment,
}) => {
  await fillDemo(client('E2E_SUPABASE_SERVICE_ROLE_KEY'), await person.session());
  const today = new SystemClock().today();
  await person.api('POST', '/snapshots', { month: monthBack(1).key, closedOn: today });
  const old = new Date(Date.now() - 40 * 86_400_000).toISOString();
  await page.route(`${environment.api}/accounts`, async (route) => {
    if (route.request().method() !== 'GET') return route.fallback();
    const response = await route.fetch();
    const rows = (await response.json()) as AccountDto[];
    await route.fulfill({
      response,
      json: rows.map((row) => ({ ...row, balanceRecordedAt: old, balanceDeclaredAt: old })),
    });
  });
  await page.goto('/sign-in');
  await person.openSession(page);
  await page.goto('/');
  await expect(page.getByTestId('dash-vessel')).toHaveAttribute('data-reason', 'old-balances');
  await expect(page.getByTestId('vessel-opens')).toContainText('можно закрыть с');
  for (const id of ['dash-calendar', 'dash-saved', 'dash-accounts'])
    await expect(page.getByTestId(id)).toBeVisible();
  for (const [width, budget] of [
    [390, 2080],
    [360, 2080],
    [320, 2290],
  ] as const) {
    await phone(page, width, 100);
    const [height, wide] = await page.evaluate(() => [
      document.documentElement.scrollHeight,
      document.documentElement.scrollWidth,
    ]);
    expect.soft(height, 'Home at ' + width).toBeLessThanOrEqual(budget);
    expect.soft(wide).toBeLessThanOrEqual(width);
  }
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

test('a single column keeps its year at double text in first steps', async ({ page, person }) => {
  await person.createAccount('First');
  await page.goto('/sign-in');
  await person.openSession(page);
  const year = new SystemClock().today().slice(0, 4);
  const tick = page.locator('.relief-tick');
  await page.goto('/start');
  await showAccounts(page);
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
    '/goals?tab=results',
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
      await textSize(page, 200);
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

test('the card keeps a large balance whole before wrapping a longer one at the minimum size', async ({
  page,
  person,
  environment,
}) => {
  await fillDemo(client('E2E_SUPABASE_SERVICE_ROLE_KEY'), await person.session());
  await page.route(environment.api + '/accounts', async (route) => {
    const response = await route.fetch();
    const rows: AccountDto[] = await response.json();
    const rub = rows.find((a) => a.currency === 'RUB')!;
    await route.fulfill({
      response,
      json: [
        {
          ...rub,
          name: 'Накопительный счёт на первый взнос за квартиру у моря',
          isPinned: true,
          balance: '128480500.75',
        },
        {
          ...rub,
          id: 'c299c1a8-c491-4e27-97fa-f4709e892632',
          name: 'Longer',
          isPinned: true,
          balance: '9000000000000000.75',
        },
      ],
    });
  });
  await page.goto('/sign-in');
  await person.openSession(page);
  await page.goto('/');
  const large = page.getByTestId('dash-card').filter({ hasText: 'Накопительный' });
  const longer = page.getByTestId('dash-card').filter({ hasText: 'Longer' });
  await expect(large).toHaveAccessibleName(/Накопительный счёт на первый взнос за квартиру у моря/);
  for (const [width, textSize, height] of [
    [360, 100, 640],
    [390, 100, 844],
    [360, 200, 844],
    [320, 100, 568],
  ] as const) {
    await phone(page, width, textSize, height);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width);
    for (const card of [large, longer]) {
      const shape = await card.evaluate((el) => {
        const digits = el.querySelector('[data-slot=amount-integer]')!;
        const range = document.createRange();
        range.selectNodeContents(digits);
        const all = [...range.getClientRects()];
        const box = el.getBoundingClientRect();
        return {
          inside: all.every((r) => r.x >= box.x && r.right <= box.right && r.bottom <= box.bottom),
          size: parseFloat(getComputedStyle(digits).fontSize),
          wraps: all[0]!.top !== all.at(-1)!.top,
        };
      });
      expect(shape.inside).toBe(true);
      expect(shape.size).toBeGreaterThanOrEqual(11);
      if (card === large) expect(shape.wraps).toBe(false);
      if (card === longer && textSize === 100) expect(shape.wraps).toBe(true);
      if (shape.wraps) expect(shape.size).toBeCloseTo(11);
    }
    expect((await large.boundingBox())!.height).toBe((await longer.boundingBox())!.height);
  }
});
