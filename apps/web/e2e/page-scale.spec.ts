import type { Page } from '@playwright/test';
import { expect, test } from './fixtures/local';

/**
 * Fingers do not change the scale of the page (TASK-194), and everything else they
 * do stays. Chromium is given a real pinch. WebKit has no way to make one outside a
 * phone, so there it is asked what it has been told: the rule on every element, and
 * the answer to Safari's own gesture.
 */

test.use({
  hasTouch: true,
  isMobile: true,
  viewport: { width: 390, height: 844 },
  serviceWorkers: 'block',
});

const scale = (page: Page) => page.evaluate(() => Math.round(visualViewport!.scale * 100) / 100);
async function pinch(page: Page, scaleFactor: number) {
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('Input.synthesizePinchGesture', { x: 195, y: 400, scaleFactor });
  await cdp.detach();
}
/** The page as it was before: what the fingers did there shows that they are fingers. */
const asBefore = (page: Page) =>
  page.route(
    (url) => !url.pathname.includes('.'),
    async (route) => {
      if (route.request().resourceType() !== 'document') return route.fallback();
      const answer = await route.fetch();
      const was = await answer.text();
      const body = was
        .replace(/maximum-scale=1,\s*user-scalable=no,\s*/, '')
        .replace('touch-action:pan-x pan-y', '')
        .replace('touch-action: pan-x pan-y', '');
      expect(body).not.toBe(was);
      await route.fulfill({ response: answer, body });
    },
  );
/** What still lets two fingers in, by the element. */
const open = (page: Page) =>
  page.evaluate(() =>
    [document.documentElement, ...document.querySelectorAll('body, body *')]
      .filter((el) => /auto|manipulation|pinch/.test(getComputedStyle(el).touchAction))
      .map((el) => `${el.tagName}.${el.getAttribute('data-testid') ?? el.getAttribute('class')}`),
  );
const gestureHeld = (page: Page) =>
  page.evaluate(() => {
    const event = new Event('gesturestart', { bubbles: true, cancelable: true });
    document.querySelector('main')!.dispatchEvent(event);
    return event.defaultPrevented;
  });

test('a pinch and a double tap leave the page as it is, and one finger scrolls it', async ({
  page,
  person,
  browserName,
}) => {
  await person.createAccount('Daily');
  await page.goto('/sign-in');
  await person.openSession(page);
  await page.goto('/accounts/new');
  await expect(page.getByTestId('form-submit')).toBeVisible();
  expect(await open(page)).toEqual([]);
  expect(await gestureHeld(page)).toBe(true);

  await page.goto('/');
  await page.getByTestId('quick-add').tap();
  await expect(page.locator('[data-slot="quick-action-sheet"]')).toBeVisible();
  expect(await open(page)).toEqual([]);

  if (browserName !== 'chromium') return;
  await pinch(page, 2);
  expect(await scale(page)).toBe(1);
  await page.goto('/accounts');
  await expect(page.getByText('Daily').first()).toBeVisible();
  await pinch(page, 2);
  expect(await scale(page)).toBe(1);
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('Input.synthesizeTapGesture', { x: 195, y: 90, tapCount: 2 });
  expect(await scale(page)).toBe(1);
  await page.goto('/accounts/new');
  await expect(page.getByTestId('form-submit')).toBeVisible();
  await cdp.send('Input.synthesizeScrollGesture', { x: 195, y: 500, yDistance: -200 });
  await expect.poll(() => page.evaluate(() => scrollY)).toBeGreaterThan(100);
});

// The tag keeps it out of WebKit (`playwright.config.ts`): a skipped run is a red one.
const PINCH = { tag: '@pinch' };
test(
  'a page zoomed before the change is whole again after a reload',
  PINCH,
  async ({ page, person }) => {
    await page.goto('/sign-in');
    await person.openSession(page);
    await asBefore(page);
    await page.goto('/accounts/new');
    await expect(page.getByTestId('form-submit')).toBeVisible();
    await pinch(page, 2);
    expect(await scale(page)).toBeGreaterThan(1.3);
    await page.unroute((url) => !url.pathname.includes('.'));
    await page.unrouteAll();
    await page.reload();
    await expect(page.getByTestId('form-submit')).toBeVisible();
    expect(await scale(page)).toBe(1);
    await pinch(page, 2);
    expect(await scale(page)).toBe(1);
  },
);

/* An iPhone zooms to a field smaller than this the moment it has the cursor, on its side too. */
test('no field is small enough for a phone to zoom to it', async ({ page, person }) => {
  await person.createAccount('Daily');
  const small = (at: string) =>
    page
      .locator('input:not([type="checkbox"], [type="radio"], [type="range"]), textarea, select')
      .evaluateAll(
        (all, at) =>
          all
            .filter((el) => parseFloat(getComputedStyle(el).fontSize) < 16)
            .map((el) => `${at}: ${el.outerHTML.slice(0, 80)}`),
        at,
      );
  const found: string[] = [];
  let looked = 0;
  const look = async (at: string) => {
    for (const [width, height] of [
      [390, 844],
      [844, 390],
    ] as const) {
      await page.setViewportSize({ width, height });
      looked += await page.locator('input, textarea, select').count();
      found.push(...(await small(at)));
    }
    await page.setViewportSize({ width: 390, height: 844 });
  };
  await page.goto('/sign-in');
  await expect(page.locator('input').first()).toBeVisible();
  await look('/sign-in');
  await person.openSession(page);
  for (const path of [
    '/accounts/new',
    '/plan/income/new',
    '/plan/expenses/new',
    '/plan/budgets/new',
    '/goals/new',
    '/assets/new',
    '/settings',
    '/settings/currencies',
    '/settings/rates',
    '/goals?tab=results',
  ]) {
    await page.goto(path);
    await expect(page.locator('main > *').first()).toBeAttached();
    await expect(page.locator('main [data-slot="skeleton"]')).toHaveCount(0);
    await look(path);
  }
  await page.goto('/');
  await page.getByTestId('quick-add').tap();
  await expect(page.locator('[data-slot="quick-action-sheet"]')).toBeVisible();
  await look('sheet');
  expect(looked).toBeGreaterThan(30);
  expect(found).toEqual([]);
});
