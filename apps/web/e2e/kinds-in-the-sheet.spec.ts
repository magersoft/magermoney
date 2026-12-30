import { DOUBLE_TAP_MS } from './support/double-tap';
import type { Page } from '@playwright/test';
import { expect, test, type Person } from './fixtures/local';

/**
 * The four kinds in the sheet of the "+" (TASK-178): one row on any phone, whole
 * words, a finger's size each, and nothing that moves when another one is chosen.
 */
const KINDS = ['balance', 'spend', 'transfer', 'inflow'] as const;
const sheetOf = (page: Page) => page.locator('[data-slot="quick-action-sheet"]');

test.use({ hasTouch: true, serviceWorkers: 'block' });

async function open(page: Page, person: Person, lang: 'ru' | 'en', text = 1) {
  await person.api('PATCH', '/me', { locale: lang });
  await page.goto('/sign-in');
  await person.openSession(page);
  await page.goto('/');
  await expect(page.getByTestId('capital-total')).toBeVisible();
  await expect(page.locator('html')).toHaveAttribute('lang', lang);
  await page.evaluate((size) => (document.documentElement.style.fontSize = size), `${16 * text}px`);
  await page.getByTestId('quick-add').tap();
  await expect(sheetOf(page)).toHaveCSS('transform', /^(none|matrix\(1, 0, 0, 1, 0, 0\))$/);
}

/** How each kind stands: its box, and how much air its word has at the tighter side. */
const stand = (page: Page) =>
  page.getByRole('radio').evaluateAll((radios) =>
    radios.map((radio) => {
      const word = document.createRange();
      word.selectNodeContents(radio.querySelector('[data-word]')!);
      const [box, text] = [radio.getBoundingClientRect(), word.getBoundingClientRect()];
      const group = radio.parentElement!.getBoundingClientRect();
      return {
        x: Math.round(box.x),
        y: Math.round(box.y),
        width: box.width,
        height: box.height,
        air: Math.min(text.left - box.left, box.right - text.right),
        within: box.left >= group.left && box.right <= group.right + 0.5,
      };
    }),
  );

const LANGS = ['ru', 'en'] as const;

for (const [width, lang] of [320, 390, 430].flatMap((w) => LANGS.map((l) => [w, l] as const)))
  test(`${width}px has the four kinds in one row, and a change moves nothing, in ${lang}`, async ({
    page,
    person,
  }) => {
    await page.setViewportSize({ width, height: width === 320 ? 568 : 844 });
    await person.createAccount('Daily');
    await open(page, person, lang);
    const title = sheetOf(page).locator('[data-slot="quick-action-title"]');
    await expect(title).toBeFocused();
    const first = await stand(page);
    expect(first).toHaveLength(4);
    expect(new Set(first.map((kind) => kind.y)).size).toBe(1);
    for (const kind of first) {
      expect(kind.within).toBe(true);
      expect(kind.air).toBeGreaterThanOrEqual(2);
      expect(kind.width).toBeGreaterThanOrEqual(44);
      expect(kind.height).toBeGreaterThanOrEqual(44);
    }
    const sheet = await sheetOf(page).boundingBox();
    const button = await page.locator('[data-slot="quick-action-confirm"]').boundingBox();
    for (const name of [...KINDS.slice(1), 'balance'] as const) {
      await page.getByTestId(`segment-${name}`).tap();
      await expect(page.getByTestId(`${name}-form`)).toBeVisible();
      await expect(sheetOf(page)).toHaveAccessibleName(
        {
          balance: /остаток|balance/i,
          transfer: /перевод|transfer/i,
          inflow: /поступление|inflow/i,
          spend: /трата|spend/i,
        }[name],
      );
      await expect(page.getByTestId(`segment-${name}`)).toHaveAttribute('aria-checked', 'true');
      expect((await title.boundingBox())!.width).toBeLessThanOrEqual(1);
      if (name === 'spend') {
        const kinds = await stand(page);
        expect(kinds.map((k) => k.x)).toEqual(first.map((k) => k.x));
        expect(new Set(kinds.map((k) => k.y)).size).toBe(1);
        const confirm = page.locator('[data-slot="spend-nav"] [data-slot="quick-action-confirm"]');
        await expect(confirm).toBeInViewport({ ratio: 1 });
        expect((await confirm.boundingBox())!.x).toBeGreaterThan(width / 2);
        await page.waitForTimeout(DOUBLE_TAP_MS + 50);
        continue;
      }
      expect(await sheetOf(page).boundingBox(), name).toEqual(sheet);
      expect((await stand(page)).map(({ x, y }) => [x, y])).toEqual(
        first.map(({ x, y }) => [x, y]),
      );
      const now = await page.locator('[data-slot="quick-action-confirm"]').boundingBox();
      expect(now, name).toEqual(button);
    }
  });

for (const [width, lang] of [320, 390].flatMap((w) => LANGS.map((l) => [w, l] as const)))
  test(`${width}px with text twice as large keeps every word whole, in ${lang}`, async ({
    page,
    person,
  }) => {
    await page.setViewportSize({ width, height: width === 320 ? 568 : 844 });
    await person.createAccount('Daily');
    await open(page, person, lang, 2);
    for (const kind of await stand(page)) {
      expect(kind.within).toBe(true);
      expect(kind.air).toBeGreaterThanOrEqual(2);
      expect(kind.height).toBeGreaterThanOrEqual(44);
    }
    expect(await sheetOf(page).evaluate((e) => e.scrollWidth - e.clientWidth)).toBe(0);
  });
