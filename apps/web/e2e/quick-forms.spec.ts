import type { Page } from '@playwright/test';
import { expect, test, type Person } from './fixtures/local';

/**
 * What the "+" opens (TASK-137), in Chromium and WebKit: a balance written down
 * in four taps, the cursor and the keys that come with it, one rule for an empty
 * press, and a small phone on which nothing is cut or lies under the button.
 */

const KINDS = ['balance', 'transfer', 'inflow', 'expense'] as const;
const sheetOf = (page: Page) => page.locator('[data-slot="quick-action-sheet"]');
const amountOf = (page: Page) => page.locator('[data-slot="quick-action-amount"] input');
const confirmOf = (page: Page) => page.locator('[data-slot="quick-action-confirm"]');

async function enter(page: Page, person: Person) {
  await page.goto('/sign-in');
  await person.openSession(page);
  await page.goto('/');
  await expect(page.getByTestId('capital-total')).toBeVisible();
}
const plus = (page: Page) => page.getByTestId('quick-add').click();
async function kind(page: Page, name: (typeof KINDS)[number]) {
  await page.getByTestId(`segment-${name}`).click();
  await expect(page.getByTestId(`${name}-form`)).toBeVisible();
}
/** Every write the page sends to the API. */
function writesOf(page: Page, environment: { api: string }) {
  const writes: string[] = [];
  page.on('request', (request) => {
    const url = new URL(request.url());
    if (
      url.origin === new URL(environment.api).origin &&
      !['GET', 'OPTIONS'].includes(request.method())
    )
      writes.push(`${request.method()} ${url.pathname}`);
  });
  return writes;
}

/* The writes are counted on the page, and a worker's requests do not pass through it. */
test.use({ serviceWorkers: 'block' });

test('a balance is written from a cold start in four taps, the typing being one', async ({
  page,
  person,
  environment,
}) => {
  const [first] = [await person.createAccount('First'), await person.createAccount('Second')];
  await enter(page, person);
  const writes = writesOf(page, environment);
  await page.evaluate(() => {
    const seen = window as unknown as { taps: number };
    seen.taps = 0;
    document.addEventListener('pointerdown', () => (seen.taps += 1), true);
  });

  await plus(page);
  await expect(amountOf(page)).toBeFocused();
  await expect(amountOf(page)).toHaveAttribute('inputmode', 'decimal');
  await page.getByTestId(`balance-pick-${first.id}`).click();
  await expect(amountOf(page)).toBeFocused();
  await page.keyboard.type('810,5');
  await confirmOf(page).click();
  await expect(sheetOf(page)).toBeHidden();

  expect(writes).toEqual([`POST /accounts/${first.id}/balances`]);
  /* The digits are not a tap here, and the audit counts them as one. */
  const taps = await page.evaluate(() => (window as unknown as { taps: number }).taps);
  expect(taps + 1).toBe(4);
  const saved = (await (await person.api('GET', '/accounts')).json()) as {
    id: string;
    balance: string;
  }[];
  expect(saved.find((a) => a.id === first.id)?.balance).toMatch(/^810\.50*$/);
});

test('amounts shown for the sheet are typed into at once', async ({ page, person }) => {
  await person.createAccount('Only');
  await enter(page, person);
  await page.getByTestId('home-hide-amounts').click();
  await plus(page);
  await page.locator('[data-slot="quick-action-amount"] [data-slot="hidden-field"]').click();
  await page.getByTestId('reveal-amounts').getByRole('button', { name: 'Показать' }).click();
  await expect(amountOf(page)).toBeFocused();
  await page.keyboard.type('25');
  await expect(amountOf(page)).toHaveValue('25');
});

test('the cursor goes along when the kind is changed, and back when it is closed', async ({
  page,
  person,
}) => {
  await person.createAccount('Only');
  await enter(page, person);
  await page.getByTestId('quick-add').focus();
  await page.keyboard.press('Enter');
  for (const name of ['transfer', 'inflow', 'expense', 'balance'] as const) {
    await kind(page, name);
    await expect(amountOf(page)).toBeFocused();
  }
  await page.getByTestId('segment-balance').focus();
  await page.keyboard.press('ArrowRight');
  await expect(page.getByTestId('segment-transfer')).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(sheetOf(page)).toBeHidden();
  await expect(page.getByTestId('quick-add')).toBeFocused();
});

test('an empty press marks every field that is needed and sends nothing, in all four', async ({
  page,
  person,
  environment,
}) => {
  await person.createAccount('First');
  await person.createAccount('Second');
  await person.api('POST', '/income-sources', {
    name: 'Work',
    grossAmount: '0',
    currency: 'USD',
    taxRate: '0',
    commissionRate: '0',
    payDays: [],
    isPrimary: false,
    activeFrom: '2026-01-01',
  });
  await enter(page, person);
  const writes = writesOf(page, environment);
  await plus(page);
  for (const [name, missing] of [
    ['balance', 2],
    ['transfer', 3],
    ['inflow', 1],
    ['expense', 3],
  ] as const) {
    await kind(page, name);
    await confirmOf(page).click();
    await expect(sheetOf(page).locator('[aria-invalid="true"]')).toHaveCount(missing);
    await expect(amountOf(page)).toHaveAttribute('aria-invalid', 'true');
    await expect(amountOf(page)).toBeFocused();
  }
  expect(writes).toEqual([]);
});

test('whoever comes to write a dinner down is told where it goes before anything is saved', async ({
  page,
  person,
}) => {
  await person.createAccount('Only');
  await enter(page, person);
  await plus(page);
  await expect(page.getByTestId('segment-expense')).toHaveText('Регулярный расход');
  await kind(page, 'expense');
  const sheet = page.getByRole('dialog', { name: 'Новый регулярный расход' });
  await expect(sheet).toHaveAccessibleDescription(/разовые покупки.*остаток/);
  await expect(confirmOf(page)).toHaveText('Создать регулярный расход');
  await kind(page, 'balance');
  await page.keyboard.type('700');
  await confirmOf(page).click();
  await expect(sheetOf(page)).toBeHidden();
  expect(await (await person.api('GET', '/expenses')).json()).toEqual([]);
});

/** A phone's keyboard: it covers the page from below and tells only `visualViewport`. */
async function withKeyboard(page: Page, height: number) {
  await page.addInitScript((covered) => {
    const typing = () => document.activeElement?.matches('input:not([type="datetime-local"])');
    const viewport = Object.defineProperties(new EventTarget(), {
      scale: { value: 1 },
      offsetTop: { value: 0 },
      offsetLeft: { value: 0 },
      width: { get: () => innerWidth },
      height: { get: () => innerHeight - (typing() ? covered : 0) },
    });
    Object.defineProperty(window, 'visualViewport', { value: viewport });
    for (const name of ['focusin', 'focusout'])
      document.addEventListener(name, () =>
        setTimeout(() => viewport.dispatchEvent(new Event('resize'))),
      );
  }, height);
}

for (const [width, height, keys] of [
  [320, 568, 230],
  [390, 844, 336],
] as const)
  test(`on ${width}px nothing is cut or under the button, and the keyboard reaches the last field`, async ({
    page,
    browserName,
    person,
  }) => {
    test.slow();
    /* Safari's own Tab skips buttons; with Option it goes through all of them. */
    const tab = browserName === 'webkit' ? 'Alt+Tab' : 'Tab';
    await page.setViewportSize({ width, height });
    await withKeyboard(page, keys);
    for (const name of ['Everyday', 'Savings', 'Travel', 'Cash', 'Rainy day'])
      await person.createAccount(name);
    await enter(page, person);
    await plus(page);

    for (const name of KINDS) {
      /* It opens on the balance: pressing that one again would only take the cursor off the amount. */
      if (name !== 'balance') await kind(page, name);
      /* It is measured once it stands: on its way up the edges move by parts of a pixel. */
      await expect(sheetOf(page)).toHaveCSS('transform', /^(none|matrix\(1, 0, 0, 1, 0, 0\))$/);
      /* No word of the kinds is shortened. */
      const cut = await page
        .getByRole('radiogroup')
        .getByRole('radio')
        .evaluateAll(
          (radios) =>
            radios.filter((radio) =>
              [radio, ...radio.querySelectorAll('*')].some(
                (e) =>
                  e.scrollWidth > e.clientWidth + 1 && getComputedStyle(e).display !== 'inline',
              ),
            ).length,
        );
      expect(cut).toBe(0);

      /* Wherever the fields are scrolled to, they end where the button's block begins. */
      const under = await sheetOf(page).evaluate((sheet) => {
        const body = sheet.querySelector('[data-slot="quick-action-body"]')!;
        const footer = sheet.querySelector('[data-slot="quick-action-footer"]')!;
        const box = footer.getBoundingClientRect();
        const found: string[] = [];
        const opened = body.scrollTop;
        for (const share of [0, 0.35, 0.7, 1]) {
          body.scrollTop = share * body.scrollHeight;
          for (let y = box.top + 1; y < box.bottom; y += 6)
            for (let x = 4; x < innerWidth; x += 24) {
              const at = document.elementFromPoint(x, y);
              if (at && !footer.contains(at)) found.push(`${x},${y} ${at.tagName}`);
            }
        }
        body.scrollTop = opened;
        return { found, gap: Math.round(box.top - body.getBoundingClientRect().bottom) };
      });
      expect(under.found).toEqual([]);
      expect(under.gap).toBe(0);

      /* From the amount, where the cursor is, on with Tab: each field stands whole over the button. */
      await expect(amountOf(page)).toBeFocused();
      const passed: (string | undefined)[] = [];
      for (let step = 0; step < 60; step++) {
        const at = await page.evaluate(async () => {
          const active = document.activeElement as HTMLElement;
          const what = active.closest('[data-testid]')?.getAttribute('data-testid') ?? undefined;
          const sheet = active.closest('[data-slot="quick-action-sheet"]')!;
          const footer = sheet.querySelector('[data-slot="quick-action-footer"]')!;
          const body = sheet.querySelector('[data-slot="quick-action-body"]')!;
          if (footer.contains(active)) return { done: true, seen: true, what };
          const stands = () => {
            const box = active.getBoundingClientRect();
            const room = body.getBoundingClientRect();
            /* A list taller than the room cannot stand in it whole: its start or its end has to. */
            return box.height <= room.height
              ? box.top >= room.top - 1 && box.bottom <= footer.getBoundingClientRect().top + 1
              : box.top < room.bottom && box.bottom > room.top;
          };
          /* The keyboard and the scroll that answers it take a few frames. */
          for (const until = Date.now() + 3000; !stands() && Date.now() < until;)
            await new Promise((done) => setTimeout(done, 30));
          return { done: false, seen: stands(), what };
        });
        if (at.done) break;
        expect(at.seen, `${name}: ${at.what}`).toBe(true);
        passed.push(at.what);
        await page.keyboard.press(tab);
      }
      await expect(confirmOf(page)).toBeFocused();
      expect(passed.length).toBeGreaterThan(3);
    }
  });
