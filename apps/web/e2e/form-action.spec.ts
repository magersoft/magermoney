import type { Page, Route } from '@playwright/test';
import { expect, test, type Person } from './fixtures/local';
import { keyboardStands, pageStands, withKeyboard } from './support/phone-keyboard';

/**
 * What a form is sent with stands in the bar (TASK-194), in Chromium and WebKit:
 * whether it is in sight and under a finger from any place of the form, and
 * whether what it has to say is too. Only a browser knows where things stand.
 */

const FORMS = [
  '/accounts/new',
  '/plan/income/new',
  '/plan/expenses/new',
  '/plan/budgets/new',
  '/goals/new',
  '/assets/new',
];
const WIDTHS = [390, 320] as const;

test.use({
  hasTouch: true,
  isMobile: true,
  viewport: { width: 390, height: 844 },
  serviceWorkers: 'block',
});

const save = (page: Page) => page.getByRole('banner').getByTestId('form-submit');
const words = (page: Page) => page.getByTestId('form-words');
const nameOf = (page: Page) => page.locator('[data-testid="source-name"] input');

async function sourceOf(person: Person): Promise<string> {
  const made = await person.api('POST', '/income-sources', {
    name: 'Work',
    grossAmount: '3000',
    currency: 'USD',
    taxRate: '0',
    commissionRate: '0',
    payDays: [12],
    isPrimary: true,
    activeFrom: '2026-01-01',
  });
  return `/plan/income/${((await made.json()) as { id: string }).id}`;
}
async function enter(page: Page, person: Person, path: string) {
  await page.goto('/sign-in');
  await person.openSession(page);
  await page.goto(path);
}
/** Answers every save with what the test says, and counts them. */
async function onSave(page: Page, answer: (route: Route) => Promise<void>) {
  const sent = { times: 0 };
  await page.route(/\/income-sources\//, async (route) => {
    if (route.request().method() !== 'PATCH') return route.continue();
    sent.times += 1;
    await answer(route);
  });
  return sent;
}
const refuse = (route: Route) =>
  route.fulfill({ status: 500, body: '{}', headers: { 'access-control-allow-origin': '*' } });
const scrollTo = (page: Page, y: number) => page.evaluate((y) => window.scrollTo(0, y), y);
/** In sight, and with nothing lying over it: what is found by each corner is itself. */
const clear = (page: Page) =>
  words(page).evaluate((el) => {
    const { left, right, top, bottom } = el.getBoundingClientRect();
    return [
      [left + 30, top + 4],
      [right - 30, top + 4],
      [left + 30, bottom - 4],
      [right - 30, bottom - 4],
    ].every(([x, y]) => el.contains(document.elementFromPoint(x!, y!)));
  });

test('every form is sent from the bar, wherever it has been scrolled to', async ({
  page,
  person,
}) => {
  /* Six forms, each at four sizes and three places of the page. */
  test.setTimeout(90_000);
  await enter(page, person, '/');
  for (const path of FORMS) {
    await page.goto(path);
    await expect(save(page)).toHaveAccessibleName(/^Создать \S+/);
    await expect(save(page)).toHaveText('Создать');
    // It is the form's own button, and the only one.
    const form = await page.locator('main form').getAttribute('id');
    await expect(save(page)).toHaveAttribute('form', form!);
    await expect(page.locator('[type="submit"]')).toHaveCount(1);
    for (const text of ['100%', '200%'])
      for (const width of WIDTHS) {
        await page.setViewportSize({ width, height: 568 });
        await page.evaluate((size) => (document.documentElement.style.fontSize = size), text);
        const at = `${path} ${width} ${text}`;
        for (const y of [0, 300, 99_999]) {
          await scrollTo(page, y);
          await expect(save(page), at).toBeInViewport({ ratio: 1 });
          const box = (await save(page).boundingBox())!;
          expect(box.width, at).toBeGreaterThanOrEqual(43.5);
          expect(box.height, at).toBeGreaterThanOrEqual(43.5);
          expect(box.x + box.width, at).toBeLessThanOrEqual(width + 0.5);
        }
      }
  }
});

test('a tap from the end of a form shows the first wrong field and sends nothing', async ({
  page,
  person,
}) => {
  await enter(page, person, `${await sourceOf(person)}/edit`);
  const sent = await onSave(page, refuse);
  await nameOf(page).fill('');
  await scrollTo(page, 99_999);
  await expect(nameOf(page)).not.toBeInViewport();
  await save(page).tap();
  await expect(page.getByTestId('source-name')).toBeInViewport({ ratio: 1 });
  await expect(nameOf(page)).toHaveAttribute('aria-invalid', 'true');
  // By touch the keyboard comes from a tap on a field and from nothing else.
  await expect(nameOf(page)).not.toBeFocused();
  const under = await page.locator('header').first().boundingBox();
  const field = await page.getByTestId('source-name').boundingBox();
  expect(field!.y).toBeGreaterThanOrEqual(under!.y + under!.height);
  expect(sent.times).toBe(0);
});

test('while it saves the button waits in its place, and a refusal is seen from anywhere', async ({
  page,
  person,
  context,
}) => {
  await enter(page, person, `${await sourceOf(person)}/edit`);
  let answer!: () => void;
  const held = new Promise<void>((resolve) => (answer = resolve));
  const sent = await onSave(page, async (route) => {
    await held;
    await refuse(route);
  });
  await nameOf(page).fill('Work 2');
  await nameOf(page).blur();
  const places = () =>
    page.locator('main form [data-field-shell]').evaluateAll((all) =>
      all.map((el) => {
        const { x, y, width, height } = el.getBoundingClientRect();
        return [x, y, width, height].map(Math.round).join();
      }),
    );
  await scrollTo(page, 200);
  const before = { button: await save(page).boundingBox(), fields: await places() };
  expect(before.fields.length).toBeGreaterThan(3);

  const { x, y, width, height } = before.button!;
  // By its place: a tap on the element itself may scroll the page first.
  await page.touchscreen.tap(x + width / 2, y + height / 2);
  await expect(page.getByTestId('page-action-pending')).toBeVisible();
  expect(await save(page).boundingBox()).toEqual(before.button);
  for (let i = 0; i < 3; i++) await page.touchscreen.tap(x + width / 2, y + height / 2);
  await page.waitForTimeout(500);
  await page.touchscreen.tap(x + width / 2, y + height / 2);
  answer();

  await expect(words(page).getByRole('alert')).toContainText('Ответа нет');
  expect(sent.times).toBe(1);
  expect(await save(page).boundingBox()).toEqual(before.button);
  expect(await places()).toEqual(before.fields);
  for (const y of [0, 200, 99_999]) {
    await scrollTo(page, y);
    await expect(words(page).getByRole('alert')).toBeInViewport({ ratio: 1 });
    await expect.poll(() => clear(page)).toBe(true);
  }
  await context.setOffline(true);
  await scrollTo(page, 0);
  await expect(page.getByTestId('form-offline')).toBeInViewport({ ratio: 1 });
  await expect(save(page)).toBeDisabled();
  await expect(save(page)).toHaveAccessibleDescription(/^Нет связи/);
  await context.setOffline(false);
  await expect(save(page)).toBeEnabled();
});

test('with large text on a tall screen a refusal is seen from anywhere too', async ({
  page,
  person,
}) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await enter(page, person, `${await sourceOf(person)}/edit`);
  await onSave(page, refuse);
  await nameOf(page).fill('Work 2');
  await page.evaluate(() => (document.documentElement.style.fontSize = '200%'));
  await save(page).tap();
  await expect(words(page).getByRole('alert')).toBeInViewport({ ratio: 1 });
  await expect.poll(() => clear(page)).toBe(true);
  for (const y of [0, 600, 99_999]) {
    await scrollTo(page, y);
    await expect.poll(() => read(page)).toBe(true);
  }
});

test('over a keyboard the bar and what it says stay in what is left of the screen', async ({
  page,
  person,
}) => {
  const [KEYS, MOVED] = [336, 90];
  await withKeyboard(page, KEYS, MOVED);
  await enter(page, person, `${await sourceOf(person)}/edit`);
  const sent = await onSave(page, refuse);
  await nameOf(page).tap();
  await nameOf(page).fill('Work 2');
  const top = () =>
    page
      .locator('header')
      .first()
      .evaluate((el) => Math.round(el.getBoundingClientRect().top));
  await expect.poll(top).toBe(MOVED);
  // «Enter» of the keyboard is the same button.
  await nameOf(page).press('Enter');
  await expect(words(page).getByRole('alert')).toBeVisible();
  await expect(nameOf(page)).toBeFocused();
  expect(sent.times).toBe(1);
  expect(await top()).toBe(MOVED);
  const box = (await words(page).boundingBox())!;
  expect(box.y).toBeGreaterThan(MOVED);
  expect(box.y + box.height).toBeLessThanOrEqual(844 - KEYS + MOVED);
  await nameOf(page).blur();
  await expect.poll(top).toBe(0);
});

test('a double tap on «Изменить» opens the form and does not send it', async ({ page, person }) => {
  /* The two taps are one gesture however slow the machine is: between them the page's time stands. */
  await page.addInitScript(() => {
    const now = performance.now.bind(performance);
    performance.now = () => (window as { stands?: number }).stands ?? now();
  });
  const time = (stands: boolean) =>
    page.evaluate((on) => {
      Object.assign(window, { stands: on ? performance.now() : undefined });
    }, stands);
  const { id } = await person.createAccount('Everyday');
  await enter(page, person, `/accounts/${id}`);
  let sent = 0;
  await page.route(/\/accounts\//, async (route) => {
    if (route.request().method() !== 'PATCH') return route.continue();
    sent += 1;
    await refuse(route);
  });
  const { x, y, width, height } = (await page.getByTestId('account-edit').boundingBox())!;
  const tap = () => page.touchscreen.tap(x + width / 2, y + height / 2);
  await time(true);
  await tap();
  await expect(save(page)).toBeVisible();
  await expect(page.locator('[data-testid="form-name"] input')).toHaveValue('Everyday');
  await tap();
  await time(false);
  await page.waitForTimeout(600);
  await expect(page).toHaveURL(/\/edit$/);
  expect(sent).toBe(0);
  await expect(page.getByTestId('page-action-pending')).toHaveCount(0);
  await page.locator('[data-testid="form-name"] input').fill('Everyday 2');
  await tap();
  await expect.poll(() => sent).toBe(1);
});

/** What is found at the middle of the field with the cursor. */
const cursorSeen = (page: Page) =>
  page.evaluate(() => {
    const field = document.activeElement!;
    const { left, top, width, height } = field.getBoundingClientRect();
    const hit = document.elementFromPoint(left + width / 2, top + height / 2);
    return (
      field.matches('input') &&
      !!hit &&
      (hit === field || !!hit.closest('label, [data-field-shell]')?.contains(field))
    );
  });

/** Every line of the refusal is what is found where it stands. */
const read = (page: Page) =>
  words(page)
    .getByRole('alert')
    .evaluate((el) => {
      const range = document.createRange();
      range.selectNodeContents(el);
      return [...range.getClientRects()].every(({ left, top, bottom }) =>
        el.contains(document.elementFromPoint(left + 4, (top + bottom) / 2)),
      );
    });

test('a refusal never lies over the field that is being typed in', async ({
  page,
  person,
  context,
}) => {
  await page.setViewportSize({ width: 320, height: 568 });
  await withKeyboard(page, 280, 50);
  await enter(page, person, `${await sourceOf(person)}/edit`);
  await onSave(page, refuse);
  const amount = page.locator('[data-testid="source-gross"] input');
  await amount.focus();
  await keyboardStands(page, 280, 50);
  await scrollTo(page, 0);
  await amount.fill('4100');
  await amount.press('Enter');
  await expect(words(page).getByRole('alert')).toBeVisible();
  await expect(amount).toBeFocused();
  await expect.poll(() => cursorSeen(page)).toBe(true);
  await expect.poll(() => clear(page)).toBe(true);
  // One more thing to say makes the words taller.
  const { height } = (await words(page).boundingBox())!;
  await context.setOffline(true);
  await expect.poll(async () => (await words(page).boundingBox())!.height).toBeGreaterThan(height);
  await expect.poll(() => cursorSeen(page)).toBe(true);
  await context.setOffline(false);
  // The keyboard comes back over words that are there already.
  await amount.blur();
  await keyboardStands(page, 0);
  await scrollTo(page, 0);
  await amount.focus();
  await expect.poll(() => cursorSeen(page)).toBe(true);
});

test('with large text on a small phone a refusal is seen to its last word', async ({
  page,
  person,
}) => {
  await page.setViewportSize({ width: 320, height: 568 });
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await withKeyboard(page, 280, 50);
  await enter(page, person, `${await sourceOf(person)}/edit`);
  await onSave(page, refuse);
  await page.evaluate(() => (document.documentElement.style.fontSize = '200%'));
  await nameOf(page).fill('Work 2');
  await nameOf(page).blur();
  await keyboardStands(page, 0);
  const { x, y, width, height } = (await save(page).boundingBox())!;
  await page.touchscreen.tap(x + width / 2, y + height / 2);
  await expect(words(page).getByRole('alert')).toBeVisible();
  await expect.poll(() => read(page)).toBe(true);
  // From the keyboard too, which leaves less room than the words need.
  await nameOf(page).focus();
  await nameOf(page).press('Enter');
  await expect.poll(() => read(page)).toBe(true);
});

test('with large text a lost connection is named beside the button it holds', async ({
  page,
  person,
  context,
}) => {
  await page.setViewportSize({ width: 320, height: 568 });
  await enter(page, person, `${await sourceOf(person)}/edit`);
  await expect(nameOf(page)).toHaveValue('Work');
  await page.evaluate(() => (document.documentElement.style.fontSize = '200%'));
  await context.setOffline(true);
  const named = () =>
    page.evaluate(() => {
      const at = document.elementFromPoint(
        innerWidth / 2,
        document.querySelector('header')!.getBoundingClientRect().bottom + 16,
      );
      document
        .querySelectorAll('[data-testid="shell-mark"]')
        .forEach((el) => ((el as HTMLElement).style.pointerEvents = 'auto'));
      const seen = document.elementFromPoint(
        innerWidth / 2,
        document.querySelector('header')!.getBoundingClientRect().bottom + 16,
      );
      document
        .querySelectorAll('[data-testid="shell-mark"]')
        .forEach((el) => ((el as HTMLElement).style.pointerEvents = ''));
      return `${seen?.textContent?.trim()} ${at === seen ? 'takes the tap' : 'lets the tap through'}`;
    });
  for (const y of [800, 0, 2000, 99_999]) {
    await scrollTo(page, y);
    if (y) {
      await expect.poll(named).toBe('Нет связи. lets the tap through');
      // Not over the words of the form: it has a ground of its own.
      expect(
        await page.getByTestId('held-by').evaluate((el) => getComputedStyle(el).backgroundColor),
      ).not.toBe('rgba(0, 0, 0, 0)');
    }
    await expect(save(page)).toBeDisabled();
  }
  // Nor after the shell has said the same at its own time.
  await expect(page.getByTestId('connection')).toContainText('Нет связи', { timeout: 6000 });
  await scrollTo(page, 800);
  await expect.poll(named).toBe('Нет связи. lets the tap through');
  await context.setOffline(false);
  await expect(save(page)).toBeEnabled();
  await expect.poll(named).not.toContain('Нет связи');
});

test('a quick change between «Изменить» and «Сохранить» is saved', async ({ page, person }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.addInitScript(() => {
    const now = performance.now.bind(performance);
    performance.now = () => (window as { stands?: number }).stands ?? now();
  });
  const { id } = await person.createAccount('Everyday');
  await enter(page, person, `/accounts/${id}`);
  let sent = 0;
  await page.route(/\/accounts\//, async (route) => {
    if (route.request().method() === 'PATCH') sent += 1;
    await route.continue();
  });
  const tap = async (at: ReturnType<Page['getByTestId']>) => {
    const { x, y, width, height } = (await at.boundingBox())!;
    await page.touchscreen.tap(x + width / 2, y + height / 2);
  };
  await expect(page.getByTestId('account-edit')).toBeVisible();
  // However slow the machine is, all three taps are within one moment.
  await page.evaluate(() => Object.assign(window, { stands: performance.now() }));
  await tap(page.getByTestId('account-edit'));
  const spending = page.getByTestId('form-spending').getByRole('switch');
  await expect(spending).toBeInViewport({ ratio: 1 });
  const was = await spending.getAttribute('aria-checked');
  await tap(spending);
  await expect(spending).not.toHaveAttribute('aria-checked', was!);
  await tap(save(page));
  await expect.poll(() => sent).toBe(1);
  await expect(page).toHaveURL(new RegExp(`/accounts/${id}$`));
});

/* A phone on its side, twice the text, a keyboard: what is left is one line high. */
test('where there is no room for a refusal beside the field, the two take turns', async ({
  page,
  person,
}) => {
  await page.setViewportSize({ width: 844, height: 390 });
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await withKeyboard(page, 190, 0);
  await enter(page, person, `${await sourceOf(person)}/edit`);
  await onSave(page, refuse);
  await page.evaluate(() => (document.documentElement.style.fontSize = '200%'));
  await nameOf(page).focus();
  await nameOf(page).fill('Work 2');
  await nameOf(page).press('Enter');
  await expect(words(page).getByRole('alert')).toBeVisible();
  await expect.poll(() => read(page)).toBe(true);
  await nameOf(page).focus();
  await expect.poll(() => cursorSeen(page)).toBe(true);
});

test('a refusal that has lost its room as the phone was turned is still in sight', async ({
  page,
  person,
}) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await withKeyboard(page, 300, 50);
  await enter(page, person, `${await sourceOf(person)}/edit`);
  await onSave(page, refuse);
  await expect(nameOf(page)).toHaveValue('Work');
  await page.evaluate(() => (document.documentElement.style.fontSize = '200%'));
  await nameOf(page).fill('Work 2');
  await nameOf(page).blur();
  await keyboardStands(page, 0);
  await save(page).tap();
  await expect.poll(() => read(page)).toBe(true);
  await expect(words(page)).toHaveCSS('position', 'sticky');
  await page.setViewportSize({ width: 844, height: 320 });
  await expect(words(page)).toHaveCSS('position', 'static');
  await expect.poll(() => read(page)).toBe(true);
});

/*
 * iOS shares what the keyboard takes between the two edges as it likes. What is left
 * of the screen is the same, so what becomes of the field and the refusal is too.
 */
const ROOMS = [
  { width: 844, height: 390, text: '150%', keys: 200, moves: [0, 199, 200], both: false },
  { width: 320, height: 568, text: '200%', keys: 280, moves: [50, 279, 280], both: false },
  { width: 390, height: 844, text: '150%', keys: 300, moves: [50, 300], both: true },
  { width: 390, height: 844, text: '200%', keys: 300, moves: [50, 300], both: true },
];
for (const { width, height, text, keys, moves, both } of ROOMS)
  for (const moved of moves)
    test(`a refusal at ${width}×${height}, text ${text}, keyboard ${keys} moved by ${moved}: ${both ? 'beside the field' : 'in its place'}`, async ({
      page,
      person,
    }) => {
      await page.setViewportSize({ width, height });
      await page.emulateMedia({ reducedMotion: 'reduce' });
      await withKeyboard(page, keys, moved);
      await enter(page, person, `${await sourceOf(person)}/edit`);
      await onSave(page, refuse);
      // iOS moves the page as far as this only for a field further down.
      const name = both && moved > 100 ? 'source-commission' : 'source-gross';
      const amount = page.locator(`[data-testid="${name}"] input`);
      await expect(amount).toHaveValue(/\d/);
      await page.evaluate((size) => (document.documentElement.style.fontSize = size), text);
      await pageStands(page);
      await amount.focus();
      await amount.fill('41');
      await keyboardStands(page, keys, moved);
      await amount.evaluate((el) => {
        const bar = document.querySelector('header')!.getBoundingClientRect().bottom;
        window.scrollBy(0, el.getBoundingClientRect().top - bar - 21);
      });
      await expect.poll(() => cursorSeen(page)).toBe(true);
      await amount.press('Enter');
      await expect(words(page).getByRole('alert')).toBeVisible();
      await expect.poll(() => read(page)).toBe(true);
      if (both) {
        // Neither goes away a moment later.
        await page.waitForTimeout(300);
        await expect(amount).toBeFocused();
        expect(await cursorSeen(page)).toBe(true);
        expect(await read(page)).toBe(true);
        const box = (await words(page).boundingBox())!;
        expect(box.y + box.height).toBeLessThanOrEqual(height - keys + moved);
      } else {
        await expect(amount).not.toBeFocused();
        // And the field comes back with the keyboard.
        await amount.focus();
        await expect.poll(() => cursorSeen(page)).toBe(true);
      }
    });
