import type { Page } from '@playwright/test';
import { expect, test, type Person } from './fixtures/local';
import { hiddenOnDevice } from './support/privacy';

/**
 * A goal answers whether it is on time (TASK-140), and what is deleted beside
 * it asks first. In Chromium and WebKit, in the built PWA.
 */

type Made = { id: string };
const made = async (person: Person, path: string, body: unknown): Promise<string> =>
  ((await (await person.api('POST', path, body)).json()) as Made).id;

/** The first days of months round this one, in UTC as the server reckons. */
const now = new Date();
const monthAt = (n: number, day: number) =>
  new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + n, day, 12));
const isoDay = (d: Date) => d.toISOString().slice(0, 10);

/** A goal of 6 000 and an account that grew by 500 in every ended month, to 3 000. */
async function saving(person: Person, targetDate: string | null, name = 'Trip') {
  const goal = await made(person, '/goals', {
    name,
    targetAmount: '6000',
    currency: 'USD',
    targetDate,
  });
  const account = await made(person, '/accounts', {
    name: `${name} money`,
    bank: 'Test bank',
    country: 'PT',
    currency: 'USD',
    kind: 'bank_account',
  });
  for (const [i, amount] of ['1500', '2000', '2500', '3000'].entries())
    await person.api('POST', `/accounts/${account}/balances`, {
      amount,
      recordedAt: monthAt(i - 4, 5).toISOString(),
    });
  await person.api('PATCH', `/accounts/${account}`, { goalId: goal });
  return { goal, account };
}
async function enter(page: Page, person: Person) {
  await page.goto('/sign-in');
  await person.openSession(page);
}
const plain = async (page: Page, id: string) =>
  (await page.getByTestId(id).innerText()).replace(/\s+/g, ' ');

test('says whether a goal is on time, what it takes and around which month it gets there', async ({
  page,
  person,
}) => {
  // 3 000 to go at 500 a month is six months: a year is enough, two months are not.
  const enough = isoDay(monthAt(12, 28));
  const early = await saving(person, enough);
  const late = await saving(
    person,
    isoDay(monthAt(2, now.getUTCDate() > 27 ? 27 : now.getUTCDate())),
    'House',
  );
  await enter(page, person);

  await page.goto('/goals');
  // The nearest date stands first.
  await expect(page.locator('h3')).toHaveText(['House', 'Trip']);
  const card = page.getByTestId(`goal-card-${early.goal}`);
  await expect(card).toContainText('Успеваете к сроку');
  await expect(page.getByTestId(`goal-card-${late.goal}`)).toContainText('Опоздаете примерно на 4');

  await card.click();
  // The list leaves first: its cards have verdicts of their own.
  await expect(card).toHaveCount(0);
  const verdict = await plain(page, 'goal-verdict');
  expect(verdict).toContain('Сейчас выходит 500,00 $');
  /* Worked out apart from the app: 3 000 over the months and the part of one that are left. */
  const needed = Number(
    /откладывать ([\d ]+,\d\d)/.exec(verdict)![1]!.replace(/ /g, '').replace(',', '.'),
  );
  const days = (Date.parse(enough) - Date.parse(isoDay(now))) / 86_400_000;
  expect(Math.abs(needed - 3000 / (days / 30.44))).toBeLessThan(5);

  // The owner's date to the day, the forecast by its month and year.
  const month = new Intl.DateTimeFormat('ru', { day: 'numeric', month: 'long', timeZone: 'UTC' });
  const wanted = monthAt(12, 28);
  const deadline = await plain(page, 'goal-deadline');
  expect(deadline).toContain(`Срок ${month.format(wanted)} ${wanted.getUTCFullYear()}`);
  expect(deadline).toMatch(/около [а-я]+ 20\d\d\.$/);

  /* The months are read with the keys, and the words follow. */
  const slider = page.getByTestId('goal-relief').getByRole('slider');
  await slider.focus();
  await page.keyboard.press('ArrowLeft');
  await expect(page.getByTestId('goal-relief-reading')).toContainText('осталось 3');
  await expect(slider).toHaveAttribute('aria-valuetext', /На счетах цели/);
  await expect(page.locator('.relief-level-label')).toHaveText(/Цель \$\s6\s000/);
});

test('says nothing of the outlook while amounts are hidden, from the first frame', async ({
  page,
  person,
}) => {
  const { goal } = await saving(person, isoDay(monthAt(12, 28)));
  await page.addInitScript(() => {
    const seen = window as unknown as { told: boolean };
    seen.told = false;
    new MutationObserver(() => {
      if (
        /спева|поздае|темп|Осталось|осталось|не хватает|откладыв/.test(
          document.body?.innerText ?? '',
        )
      )
        seen.told = true;
    }).observe(document, { subtree: true, childList: true, characterData: true });
  });
  const told = () => page.evaluate(() => (window as unknown as { told: boolean }).told);
  await enter(page, person);
  await page.goto(`/goals/${goal}`);
  await expect(page.getByTestId('goal-verdict')).toBeVisible();
  // The observer sees them when they are there.
  expect(await told()).toBe(true);

  await page.goto('/');
  const eye = page.getByTestId('home-hide-amounts');
  await eye.click();
  await expect(eye).toHaveAttribute('aria-pressed', 'true');
  await expect.poll(() => hiddenOnDevice(page)).toBe(true);
  for (const path of ['/goals', `/goals/${goal}`]) {
    await page.goto(path);
    await expect(page.locator('main')).toContainText('••••');
    await page.waitForLoadState('networkidle');
    expect(await told()).toBe(false);
    await expect(page.locator('main')).toContainText(`Срок `);
    await expect(page.locator('.relief-level')).toHaveCount(0);
  }
});

test('deletes a source and a valuation only after a yes, by the keyboard alone', async ({
  page,
  person,
}) => {
  const source = await made(person, '/income-sources', {
    name: 'Side job',
    grossAmount: '600',
    currency: 'USD',
    taxRate: '0',
    commissionRate: '0',
    payDays: [12],
    isPrimary: false,
    activeFrom: '2026-01-01',
  });
  const asset = await made(person, '/assets', {
    name: 'Bike',
    currency: 'USD',
    countsInTotal: true,
  });
  for (const [value, valuedOn] of [
    ['900', '2025-03-01'],
    ['800', '2026-03-01'],
  ])
    await person.api('POST', `/assets/${asset}/valuations`, { value, valuedOn });
  await enter(page, person);

  await page.goto(`/plan/income/${source}`);
  const remove = page.getByTestId('source-delete');
  await expect(page.locator('main').getByRole('button').first()).toHaveText('Изменить');
  await remove.focus();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('alertdialog')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('alertdialog')).toHaveCount(0);
  await expect(remove).toBeFocused();
  await person.api('GET', '/income-sources');
  await expect(page.getByTestId('source-title')).toHaveText('Side job');
  const sources = async () =>
    ((await (await person.api('GET', '/income-sources')).json()) as Made[]).map((s) => s.id);
  expect(await sources()).toEqual([source]);
  await page.keyboard.press('Enter');
  await page.getByTestId('source-delete-confirm').focus();
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(/\/plan\?tab=income/);
  expect(await sources()).toEqual([]);

  await page.goto(`/assets/${asset}`);
  const rows = page.getByRole('list', { name: 'История оценок' }).getByRole('button');
  await expect(rows).toHaveCount(2);
  await rows.first().focus();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('alertdialog')).toContainText('снова станет оценка от 1 марта 2025');
  await page.getByTestId('valuation-remove-cancel').press('Enter');
  await expect(rows.first()).toBeFocused();
  await expect(rows).toHaveCount(2);
  await page.keyboard.press('Enter');
  await page.getByTestId('valuation-remove-confirm').press('Enter');
  await expect(rows).toHaveCount(1);
  await expect(page.getByRole('heading', { name: 'История оценок' })).toBeFocused();
});
