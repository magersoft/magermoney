import type { Locator, Page } from '@playwright/test';
import { expect, test, type Person } from './fixtures/local';
import { closed, deviceLock, lockScreen, PIN, setPin } from './support/device-lock';
import { expectUncovered } from './support/uncovered';

/**
 * Balances nobody has updated for long, put right one after another
 * (TASK-158), in Chromium and WebKit: by touch on a small phone, by the
 * keyboard alone, without a network and across the device lock. What happens to
 * an account in the archive and to fast taps, and how a balance that had not
 * changed is told afterwards, is TASK-166.
 */

const line = (page: Page) => page.getByTestId('old-balances');
const list = (page: Page) => page.getByTestId('old-balances-list');
const sheetOf = (page: Page) => page.locator('[data-slot="quick-action-sheet"]');
const amountOf = (page: Page) => page.locator('[data-slot="quick-action-amount"] input');
const confirmOf = (page: Page) => page.locator('[data-slot="quick-action-confirm"]');
const whose = (page: Page) => page.getByTestId('balance-of');
/** Longer than a press lets the second tap of a double one go. */
const breath = (page: Page) => page.waitForTimeout(450);
/** It has come all the way in, however long the machine takes for that. */
const isStill = (sheet: Element) =>
  sheet.getAnimations().length === 0 && new DOMMatrix(getComputedStyle(sheet).transform).isIdentity;
/** While its sheet still comes in, 44 px may read as 43.99998 in WebKit: the edges are rounded, not the height. */
const heightOf = async (target: Locator) =>
  Math.round((await target.boundingBox())!.height * 100) / 100;

async function writtenDaysAgo(person: Person, name: string, amount: string, days: number) {
  /* By the calendar: over a change of the clocks 90 times 24 hours are 89 days late in the evening. */
  const at = new Date();
  at.setDate(at.getDate() - days);
  const recordedAt = at.toISOString();
  const answer = await person.api('POST', '/accounts', {
    name,
    bank: 'Old test provider',
    country: 'PT',
    currency: 'USD',
    kind: 'bank_account',
    openingBalance: { amount, recordedAt },
  });
  return (await answer.json()) as { id: string; name: string };
}
/** Three to put right, the longest first, and one that is fine. */
async function three(person: Person) {
  const cold = await writtenDaysAgo(person, 'Cold', '100', 90);
  const deposit = await writtenDaysAgo(person, 'Deposit', '200', 60);
  const cash = await writtenDaysAgo(person, 'Cash', '300', 30);
  await writtenDaysAgo(person, 'Daily', '400', 2);
  return { cold, deposit, cash };
}
async function enter(page: Page, person: Person, path = '/') {
  await page.goto('/sign-in');
  await person.openSession(page);
  await page.goto(path);
  await expect(page.getByTestId('capital-total')).toBeVisible();
}
const saved = async (person: Person) =>
  Object.fromEntries(
    ((await (await person.api('GET', '/accounts')).json()) as { name: string; balance: string }[])
      .map((a) => [a.name, Number(a.balance)] as const)
      .sort(),
  );
const entries = async (person: Person, id: string) =>
  ((await (await person.api('GET', `/accounts/${id}/balances`)).json()) as unknown[]).length;

/* The writes go past a worker's own requests, and a page of one test never meets another build. */
test.use({ serviceWorkers: 'block' });

test.describe('by touch on a small phone', () => {
  test.use({ hasTouch: true, viewport: { width: 320, height: 568 } });

  test('three balances take three answers, and the line is gone', async ({ page, person }) => {
    const { cold, deposit } = await three(person);
    await enter(page, person);
    const total = await page.getByTestId('capital-total').textContent();
    await line(page).tap();
    await expect(list(page).getByRole('listitem')).toHaveCount(3);
    await expect(list(page)).toContainText('Обновлён 90 дней назад');
    await page.getByTestId(`old-balance-${cold.id}`).tap();

    await expect(whose(page)).toHaveText('Cold');
    /* The keyboard waits for a tap on the field, on each account that is answered without one. */
    await expect(amountOf(page)).not.toBeFocused();
    await breath(page);
    await page.getByTestId('balance-unchanged').tap();
    await expect(whose(page)).toHaveText('Deposit');
    await expect(amountOf(page)).not.toBeFocused();

    await amountOf(page).tap();
    await page.keyboard.type('250');
    await breath(page);
    await expect(page.getByTestId('balance-change')).toContainText('50');
    await confirmOf(page).tap();
    await expect(whose(page)).toHaveText('Cash');
    await expect(amountOf(page)).toBeFocused();
    await expect(amountOf(page)).toHaveValue('');
    await breath(page);
    await page.getByTestId('balance-skip').tap();
    await expect(sheetOf(page)).toBeHidden();

    expect(await saved(person)).toEqual({ Cold: 100, Deposit: 250, Cash: 300, Daily: 400 });
    expect(await entries(person, cold.id)).toBe(2);
    expect(await entries(person, deposit.id)).toBe(2);
    await expect(page.getByTestId('capital-total')).not.toHaveText(total!);

    /* One is left, so the line opens it at once. */
    await expect(line(page)).toContainText('Cash');
    await line(page).tap();
    await expect(whose(page)).toHaveText('Cash');
    await breath(page);
    await page.getByTestId('balance-unchanged').tap();
    await expect(sheetOf(page)).toBeHidden();
    await expect(line(page)).toHaveCount(0);
    await page.reload();
    await expect(page.getByTestId('capital-total')).toBeVisible();
    await expect(line(page)).toHaveCount(0);
  });

  /*
   * The page's clock stands still but for what is passed here, so the taps are
   * 100 ms apart for the app however slow the machine is.
   */
  test('a series of taps in one place answers for one account', async ({ page, person }) => {
    const { cold, deposit, cash } = await three(person);
    await page.clock.install();
    await enter(page, person);
    await line(page).tap();
    await page.getByTestId(`old-balance-${cold.id}`).tap();
    await expect(whose(page)).toHaveText('Cold');
    await expect(amountOf(page)).not.toBeFocused();
    /* The sheet has stopped coming in, so this is where its button stays. */
    await expect.poll(() => sheetOf(page).evaluate(isStill)).toBe(true);
    const button = page.getByTestId('balance-unchanged');
    const box = (await button.boundingBox())!;
    const [x, y] = [box.x + box.width / 2, box.y + box.height / 2];
    const tap = () => page.touchscreen.tap(x, y);
    const underFinger = () =>
      page.evaluate(
        (at) =>
          document.elementFromPoint(at.x, at.y)?.closest('button')?.getAttribute('data-testid'),
        { x, y },
      );
    /** What the server answers comes in real time; the page's own timers get a tick at a look. */
    const shows = (name: string) =>
      expect
        .poll(async () => (await page.clock.runFor(1), whose(page).textContent()), {
          intervals: [50],
        })
        .toBe(name);
    const asked: string[] = [];
    page.on('request', (r) => {
      const path = new URL(r.url()).pathname;
      if (/\/balances$/.test(path) && r.method() === 'POST')
        asked.push(`write ${path.split('/')[2]}`);
      else if (path === '/accounts' && r.method() === 'GET') asked.push('check');
    });
    const writes = () => asked.filter((a) => a.startsWith('write'));

    await page.clock.pauseAt(Date.now() + 60_000);
    await tap();
    await shows('Deposit');
    await page.clock.runFor(10);
    asked.length = 0;
    for (let i = 0; i < 8; i++) {
      await page.clock.runFor(100);
      await tap();
    }
    await page.clock.runFor(1);
    expect(await underFinger()).toBe('balance-unchanged');
    expect(asked).toEqual([]);
    await expect(whose(page)).toHaveText('Deposit');

    /* A tap by itself is an answer again, after no more than a double one ever waited for. */
    await page.clock.runFor(350);
    await tap();
    await shows('Cash');
    expect(writes()).toEqual([`write ${deposit.id}`]);
    expect([
      await entries(person, cold.id),
      await entries(person, deposit.id),
      await entries(person, cash.id),
    ]).toEqual([2, 2, 1]);
  });

  test('an account that goes to the archive meanwhile takes nothing and is passed over', async ({
    page,
    person,
  }) => {
    const { cold, deposit, cash } = await three(person);
    const why = 'Этот счёт уже в архиве';
    await enter(page, person);
    await line(page).tap();
    await page.getByTestId(`old-balance-${cold.id}`).tap();
    await breath(page);
    await person.api('POST', `/accounts/${cold.id}/archive`);
    await page.getByTestId('balance-unchanged').tap();
    await expect(sheetOf(page)).toContainText(why);
    await expect(whose(page)).toHaveText('Cold');
    await expect(page.getByTestId('balance-unchanged')).toHaveAttribute('aria-disabled', 'true');
    await expect(confirmOf(page)).toBeDisabled();
    await expectUncovered(page.getByTestId('balance-skip'));
    await page.getByTestId('balance-skip').tap();
    await expect(whose(page)).toHaveText('Deposit');
    await expect(sheetOf(page)).not.toContainText(why);

    /* An amount that was typed is refused by the server, which is who knows. */
    await expect(amountOf(page)).not.toBeFocused();
    await amountOf(page).tap();
    await page.keyboard.type('250');
    await person.api('POST', `/accounts/${deposit.id}/archive`);
    await confirmOf(page).tap();
    await expect(sheetOf(page)).toContainText(why);
    await expect(whose(page)).toHaveText('Deposit');
    await expect(page.locator('[data-sonner-toast]')).toHaveCount(0);
    await breath(page);
    await page.getByTestId('balance-skip').tap();
    await expect(whose(page)).toHaveText('Cash');
    await breath(page);
    await page.getByTestId('balance-unchanged').tap();
    await expect(sheetOf(page)).toBeHidden();
    expect([
      await entries(person, cold.id),
      await entries(person, deposit.id),
      await entries(person, cash.id),
    ]).toEqual([1, 1, 2]);
  });

  test('a balance that had not changed is told as confirmed, and can be taken back', async ({
    page,
    person,
  }) => {
    const { cold } = await three(person);
    await person.api('POST', `/accounts/${cold.id}/balances`, { amount: '100' });
    await enter(page, person);
    /* The last of the two is made the way a person makes it. */
    await page.goto(`/accounts/${cold.id}`);
    await page.getByTestId('account-record').tap();
    await expect(amountOf(page)).toBeVisible();
    await expect(amountOf(page)).not.toBeFocused();
    await amountOf(page).tap();
    await page.keyboard.type('100');
    await confirmOf(page).tap();
    await expect(sheetOf(page)).toBeHidden();
    const row = page.locator('[data-slot="transaction-row"]');
    await expect(row).toHaveCount(1);
    await expect(row).toContainText('Остаток подтверждён');
    await expect(row).toContainText('2 раза');
    await expect(row.locator('[data-slot="amount-lockup"]')).toHaveCount(0);

    const takeBack = async () => {
      await row.tap();
      await page.getByTestId('balance-delete').tap();
      await page.getByTestId('balance-delete-confirm').tap();
      await expect(sheetOf(page)).toBeHidden();
    };
    await takeBack();
    await expect(row).not.toContainText('2 раза');
    await expect(row).toContainText('Остаток подтверждён');
    expect(await entries(person, cold.id)).toBe(2);
    await takeBack();
    await expect(row).toHaveCount(0);
    expect(await entries(person, cold.id)).toBe(1);
    /* The age is of the balance that is left, 90 days old. */
    await page.goto('/');
    await line(page).tap();
    await expect(page.getByTestId(`old-balance-${cold.id}`)).toContainText('90 дней назад');
  });

  for (const text of [100, 200])
    test(`nothing is cut and everything can be pressed with the text at ${text} %`, async ({
      page,
      person,
    }) => {
      await writtenDaysAgo(person, 'A provider with quite a long name', '1234567.89', 90);
      const { cold } = await three(person);
      await page.addInitScript(
        (size) =>
          document.addEventListener(
            'DOMContentLoaded',
            () => (document.documentElement.style.fontSize = `${size}%`),
          ),
        text,
      );
      await enter(page, person);
      const wide = () =>
        page.evaluate(() => {
          const over = [...document.querySelectorAll<HTMLElement>('[role="dialog"], main')].filter(
            (e) => e.scrollWidth > e.clientWidth + 1,
          );
          return over.length + Number(document.documentElement.scrollWidth > innerWidth);
        });
      expect(await wide()).toBe(0);
      expect(await heightOf(line(page))).toBeGreaterThanOrEqual(44);
      await line(page).tap();
      expect(await wide()).toBe(0);
      await page.getByTestId(`old-balance-${cold.id}`).tap();
      await expect(whose(page)).toHaveText('Cold');
      await breath(page);
      expect(await wide()).toBe(0);
      for (const button of [
        page.getByTestId('balance-unchanged'),
        page.getByTestId('balance-skip'),
        confirmOf(page),
      ]) {
        await button.scrollIntoViewIfNeeded();
        await button.click({ trial: true });
        const box = (await button.boundingBox())!;
        expect(await heightOf(button)).toBeGreaterThanOrEqual(44);
        expect(box.x).toBeGreaterThanOrEqual(0);
        expect(box.x + box.width).toBeLessThanOrEqual(320);
      }
      /* Scrolled down to the button, the person meets the next account by its name. */
      await page.getByTestId('balance-unchanged').scrollIntoViewIfNeeded();
      await page.getByTestId('balance-unchanged').tap();
      await expect(whose(page)).toHaveText('Deposit');
      await expect(whose(page)).toBeInViewport({ ratio: 1 });
      await expectUncovered(whose(page));
      expect(await wide()).toBe(0);
      const undo = page.getByTestId('recorded-undo');
      await undo.scrollIntoViewIfNeeded();
      await undo.tap();
      await expect(page.getByTestId('recorded-line')).toContainText('Запись отменена');
      expect(await entries(person, cold.id)).toBe(1);
    });
});

for (const viewport of [
  { width: 320, height: 568 },
  { width: 390, height: 500 },
])
  test.describe(`in the middle of a round, ${viewport.width}×${viewport.height}`, () => {
    test.use({ hasTouch: true, viewport });

    test('the record before is taken back in the sheet, and what is typed stays', async ({
      page,
      person,
    }) => {
      const { cold, deposit } = await three(person);
      await enter(page, person);
      await line(page).tap();
      await page.getByTestId(`old-balance-${cold.id}`).tap();
      await amountOf(page).tap();
      await page.keyboard.type('110');
      await confirmOf(page).tap();
      await expect(whose(page)).toHaveText('Deposit');
      const past = page.getByTestId('recorded-line');
      await expect(past).toContainText('Прошлая запись');
      await expect(past).toContainText('Cold');
      await expect(past).not.toContainText('Deposit');
      expect(await entries(person, cold.id)).toBe(2);
      await page.keyboard.type('250');
      /* A toast needs a moment to come in, and none may. */
      await page.waitForTimeout(600);
      await expect(page.locator('[data-sonner-toast]')).toHaveCount(0);
      for (const shown of [whose(page), amountOf(page), past, confirmOf(page)]) {
        await expect(shown).toBeInViewport({ ratio: 1 });
        await expectUncovered(shown);
      }

      await page.getByTestId('recorded-undo').tap();
      await expect(past).toContainText('Запись отменена');
      await expect(page.getByTestId('recorded-undo')).toHaveCount(0);
      expect(await entries(person, cold.id)).toBe(1);
      await expect(whose(page)).toHaveText('Deposit');
      await expect(amountOf(page)).toHaveValue('250');
      await expectUncovered(whose(page));

      /* The account is as old as it was, so its turn comes again. */
      await confirmOf(page).tap();
      await expect(whose(page)).toHaveText('Cold');
      await expect(page.getByTestId('balance-before')).toContainText('100');
      await page.locator('[data-slot="quick-action-close"]').tap();
      await expect(sheetOf(page)).toBeHidden();
      /* Out of the round the last record is told as any other. */
      await expect(page.locator('[data-sonner-toast]')).toHaveCount(1);
      await expect(page.locator('[data-sonner-toast]')).toContainText('Deposit');
      await line(page).tap();
      await expect(list(page).getByRole('listitem')).toHaveCount(2);
      await expect(list(page)).toContainText('Cold');
      expect(await saved(person)).toEqual({ Cold: 100, Deposit: 250, Cash: 300, Daily: 400 });
      expect(await entries(person, deposit.id)).toBe(2);
    });
  });

test('«it has not changed» puts nothing over what another device did', async ({ page, person }) => {
  const { cold, deposit } = await three(person);
  await enter(page, person);
  await line(page).click();
  await page.getByTestId(`old-balance-${cold.id}`).click();
  await expect(page.getByTestId('balance-before')).toContainText('100');
  await person.api('POST', `/accounts/${cold.id}/balances`, { amount: '450' });
  await breath(page);
  await page.getByTestId('balance-unchanged').click();
  await expect(page.getByTestId('balance-check')).toContainText('ничего не записано');
  await expect(page.getByTestId('balance-before')).toContainText('450');
  await expect(whose(page)).toHaveText('Cold');
  expect(await entries(person, cold.id)).toBe(2);
  await breath(page);
  await page.getByTestId('balance-unchanged').click();

  /* A transfer leaves the account old, so this is the one met most often. */
  await expect(whose(page)).toHaveText('Deposit');
  await person.api('POST', '/transfers', {
    fromAccountId: deposit.id,
    toAccountId: cold.id,
    amountSent: '50',
  });
  /* The answer takes its time: the button waits for it and takes no second press. */
  await page.route(/\/accounts$/, async (route) => {
    await new Promise((done) => setTimeout(done, 1500));
    await route.continue();
  });
  await breath(page);
  await page.getByTestId('balance-unchanged').click();
  await expect(page.getByTestId('balance-unchanged')).toHaveAttribute('aria-busy', 'true');
  await page.getByTestId('balance-unchanged').click({ force: true });
  await expect(page.getByTestId('balance-before')).toContainText('150');
  await expect(whose(page)).toHaveText('Deposit');
  await page.unroute(/\/accounts$/);

  /* No answer at all: nothing is written, and an amount typed by hand still is. */
  await page.route(/\/accounts$/, (route) => route.abort());
  await breath(page);
  await page.getByTestId('balance-unchanged').click();
  await expect(page.getByTestId('balance-check')).toContainText('Не получилось проверить');
  expect(await saved(person)).toEqual({ Cold: 500, Deposit: 150, Cash: 300, Daily: 400 });
  await page.keyboard.type('151');
  await confirmOf(page).click();
  await expect(whose(page)).toHaveText('Cash');
  expect(await saved(person)).toMatchObject({ Cold: 500, Deposit: 151 });
});

test('the keyboard alone goes through all of it, and the focus is never lost', async ({
  page,
  person,
}) => {
  await three(person);
  await enter(page, person, '/accounts');
  await line(page).focus();
  await page.keyboard.press('Enter');
  await expect(list(page)).toBeVisible();
  const first = list(page).getByRole('listitem').first().getByRole('button');
  await first.focus();
  await page.keyboard.press('Enter');
  await expect(whose(page)).toHaveText('Cold');
  await expect(amountOf(page)).toBeFocused();
  await page.keyboard.type('110');
  await breath(page);
  await page.keyboard.press('Enter');
  await expect(whose(page)).toHaveText('Deposit');
  await expect(amountOf(page)).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(sheetOf(page)).toBeHidden();
  await expect(line(page)).toBeFocused();
  expect(await saved(person)).toEqual({ Cold: 110, Deposit: 200, Cash: 300, Daily: 400 });
});

test('without a network the round goes on, and the balances leave once there is one', async ({
  page,
  person,
  whileOffline,
}) => {
  const { cold } = await three(person);
  await enter(page, person);
  await line(page).click();
  await whileOffline(async () => {
    await page.getByTestId(`old-balance-${cold.id}`).click();
    await breath(page);
    await page.getByTestId('balance-unchanged').click();
    await expect(whose(page)).toHaveText('Deposit', { timeout: 15_000 });
    await expect(page.getByTestId('recorded-line')).toContainText('Прошлая запись ждёт связи');
    await expect(page.getByTestId('recorded-line')).toContainText('Cold');
    await expect(page.getByTestId('recorded-undo')).toHaveCount(0);
    await expect(page.locator('[data-sonner-toast]')).toHaveCount(0);
    await page.keyboard.type('222');
    await breath(page);
    await confirmOf(page).click();
    await expect(whose(page)).toHaveText('Cash', { timeout: 15_000 });
    await page.keyboard.press('Escape');
    await expect(page.locator('[data-sonner-toast]')).toContainText('Сохранено на устройстве');
    await expect(line(page)).toContainText('Cash');
    expect(await entries(person, cold.id)).toBe(1);
  });
  await expect.poll(() => saved(person), { timeout: 20_000 }).toMatchObject({ Deposit: 222 });
  await expect.poll(() => entries(person, cold.id)).toBe(2);
});

test('a balance written before the archive leaves the device, and one after it is kept and told', async ({
  page,
  person,
  whileOffline,
}) => {
  const { cold, deposit } = await three(person);
  await enter(page, person);
  await line(page).click();
  await whileOffline(async () => {
    await page.getByTestId(`old-balance-${cold.id}`).click();
    await expect(amountOf(page)).toBeFocused();
    await page.keyboard.type('111');
    await person.api('POST', `/accounts/${deposit.id}/archive`);
    await confirmOf(page).click();
    await expect(whose(page)).toHaveText('Deposit', { timeout: 15_000 });
    await person.api('POST', `/accounts/${cold.id}/archive`);
    /* The device has not heard of either. */
    await page.keyboard.type('222');
    await confirmOf(page).click();
    await expect(whose(page)).toHaveText('Cash', { timeout: 15_000 });
    await page.keyboard.press('Escape');
  });
  await expect.poll(() => saved(person), { timeout: 20_000 }).toMatchObject({ Cold: 111 });
  await expect(page.getByTestId('unsaved-notice')).toBeVisible({ timeout: 20_000 });
  expect(await saved(person)).toMatchObject({ Deposit: 200 });
  await page.getByTestId('unsaved-notice').click();
  const kept = page.getByTestId('unsaved-sheet').getByRole('listitem');
  await expect(kept).toHaveCount(1);
  await expect(kept).toContainText('Deposit');
  await expect(kept).toContainText('Счёт уже в архиве');

  /* Back from the archive, it takes what was kept. */
  await person.api('POST', `/accounts/${deposit.id}/unarchive`);
  await kept.locator('[data-testid^="unsaved-retry-"]').click();
  await expect.poll(() => saved(person), { timeout: 20_000 }).toMatchObject({ Deposit: 222 });
  await expect(page.getByTestId('unsaved-notice')).toHaveCount(0);
});

test('the lock closes over a round, and it is there again at the same account', async ({
  page,
  person,
}) => {
  const { cold } = await three(person);
  await enter(page, person);
  await setPin(page);
  await closed(page);
  expect(await deviceLock(page, 'unlock', PIN)).toBe('ok');
  await expect(lockScreen(page)).toHaveCount(0);
  await line(page).click();
  await page.getByTestId(`old-balance-${cold.id}`).click();
  await breath(page);
  await page.getByTestId('balance-skip').click();
  await expect(whose(page)).toHaveText('Deposit');
  await page.keyboard.type('55');
  expect(await deviceLock(page, 'lockNow')).toBe('ok');
  await closed(page);
  await expect(sheetOf(page)).toHaveCount(0);
  await expect(page.locator('body')).not.toContainText('Deposit');
  expect(await deviceLock(page, 'unlock', PIN)).toBe('ok');
  await expect(lockScreen(page)).toHaveCount(0);
  await expect(whose(page)).toHaveText('Deposit');
  await expect(amountOf(page)).toHaveValue('55');
});

test('another person on the same device sees nothing of it', async ({ page, person, twin }) => {
  await three(person);
  await twin.createAccount('Fresh');
  await enter(page, person);
  await expect(line(page)).toBeVisible();
  await enter(page, twin);
  await expect(page.getByTestId('dash-accounts')).toContainText('Fresh');
  await expect(line(page)).toHaveCount(0);
});
