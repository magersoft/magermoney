import { SystemClock } from '@magermoney/domain';
import { expect, test } from './fixtures/local';
import { client, fillDemo } from './support/demo-user';
import type { AccountDto, IncomeSourceDto, RateDto } from '@magermoney/contracts';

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
      if (
        getComputedStyle(box).overflowX === 'visible' &&
        !box.matches('a, button, li, [data-amount]')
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
  return { checked, clipped };
}

test('the close is reachable above the pill and every line fits at double text size', async ({
  page,
  person,
  environment,
}) => {
  test.setTimeout(90000);
  await fillDemo(client('E2E_SUPABASE_SERVICE_ROLE_KEY'), await person.session());
  // One old balance with a name long enough for two lines and a stale display rate.
  await page.route(environment.api + '/accounts', async (route) => {
    const response = await route.fetch();
    const json: AccountDto[] = await response.json();
    const today = new SystemClock().today();
    for (const account of json) account.balanceDeclaredAt = today + 'T09:00:00Z';
    json[0] = {
      ...json[0]!,
      name: 'Накопительный счёт на отпуск',
      balanceDeclaredAt: '2020-01-01T10:00:00Z',
    };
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
    const point = await link.evaluate((el) => {
      const r = el.getBoundingClientRect();
      const x = r.left + r.width / 2,
        y = r.top + r.height / 2;
      return { x, y, hit: scrollY === 0 && el.contains(document.elementFromPoint(x, y)) };
    });
    expect(point.hit).toBe(true);
    await page.touchscreen.tap(point.x, point.y);
    await expect(page.getByTestId('close-next')).toBeVisible();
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
      await page.evaluate(async () => {
        document.documentElement.style.fontSize = '200%';
        await document.fonts.ready;
      });
      const report = await page.evaluate(lines);
      expect(report.checked).toBeGreaterThan(5);
      expect.soft(report.clipped, id).toBe(0);
    }
  }
});
