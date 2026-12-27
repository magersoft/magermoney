import type { Locator, Page } from '@playwright/test';
import { expect, test, type Person } from './fixtures/local';

/**
 * The small sheets beside the "+" (TASK-153): a valuation, a rate by hand, a
 * month, an account for a goal. They stand as the sheet of a balance does, on
 * any width and with large text, and the first two write what is typed in them.
 */

test.use({ serviceWorkers: 'block' });

async function records(person: Person) {
  const add = async (list: string, body: object) =>
    ((await (await person.api('POST', list, body)).json()) as { id: string }).id;
  const account = await person.createAccount('Alpha');
  return {
    account: account.id,
    asset: await add('/assets', {
      name: 'Alpha',
      currency: 'EUR',
      countsInTotal: false,
      acquiredOn: '2025-02-28',
      purchasePrice: null,
    }),
    goal: await add('/goals', {
      name: 'Alpha',
      targetAmount: '100',
      currency: 'EUR',
      targetDate: null,
    }),
  };
}
const SHEETS = (of: Awaited<ReturnType<typeof records>>) => [
  { name: 'balance', path: `/accounts/${of.account}`, by: 'account-record' },
  { name: 'valuation', path: `/assets/${of.asset}`, by: 'asset-revalue-open' },
  { name: 'rate', path: '/settings/rates', by: 'rates-set-manual' },
  { name: 'period', path: `/accounts/${of.account}`, by: 'account-period-open' },
  { name: 'link', path: `/goals/${of.goal}`, by: 'goal-link-open' },
];

/** The room the parts of a sheet leave at its sides, and what stands out of it. */
const standing = (dialog: Locator) =>
  dialog.evaluate((panel) => {
    const rem = Number.parseFloat(getComputedStyle(document.documentElement).fontSize);
    const box = panel.getBoundingClientRect();
    /* What does not fit scrolls: the room below is what is left at the end of it. */
    for (const el of [panel, ...panel.querySelectorAll('*')]) el.scrollTop = el.scrollHeight;
    const title = panel.querySelector('h2')!.getBoundingClientRect();
    const parts = [...panel.querySelectorAll('[data-field-shell], button')]
      .filter((el) => !/close/.test(el.getAttribute('data-slot') ?? ''))
      .map((el) => el.getBoundingClientRect())
      .filter((r) => r.width > 0);
    const last = Math.max(...parts.map((r) => r.bottom));
    return {
      title: Math.round((title.left - box.left) / rem),
      left: Math.round(Math.min(...parts.map((r) => r.left - box.left)) / rem),
      right: Math.round(Math.min(...parts.map((r) => box.right - r.right)) / rem),
      below: (box.bottom - last) / rem >= 0.99,
      wide: Math.round(box.width) <= Math.min(innerWidth, 32 * rem),
      middle: Math.abs(box.left + box.right - innerWidth) <= 1,
      /* Words that stand out of their button, or a sheet that moves sideways. */
      cut: [panel, ...panel.querySelectorAll('button')].some(
        (el) => el.scrollWidth > el.clientWidth + 1,
      ),
      inside: Math.round(box.top) >= 0,
    };
  });
/** How far the words of the title beside the cross stop short of it. */
const beforeCross = (dialog: Locator) =>
  dialog.evaluate((panel) => {
    const words = document.createRange();
    words.selectNodeContents(panel.querySelector('h2')!);
    const cross = panel.querySelector('[data-slot$="-close"]')!.getBoundingClientRect();
    /* A line that goes on under the cross is out of its way. */
    const beside = [...words.getClientRects()].filter(
      (r) => r.bottom > cross.top && r.top < cross.bottom,
    );
    return Math.min(...beside.map((r) => cross.left - r.right));
  });
const largeText = (page: Page) =>
  page.addInitScript(() =>
    document.addEventListener('DOMContentLoaded', () => {
      document.documentElement.style.fontSize = '200%';
    }),
  );

for (const text of [100, 200] as const)
  test(`the small sheets stand as the balance sheet does, text ${text}%`, async ({
    page,
    person,
  }) => {
    const sheets = SHEETS(await records(person));
    if (text === 200) await largeText(page);
    await page.goto('/sign-in');
    await person.openSession(page);
    for (const { name, path, by } of sheets) {
      await page.goto(path);
      await page.getByTestId(by).first().click();
      const dialog = page.getByRole('dialog');
      await expect(dialog).toBeVisible();
      for (const width of [320, 390, 1440]) {
        await page.setViewportSize({ width, height: 844 });
        await expect
          .poll(() => standing(dialog), `${name} at ${width}px`)
          .toEqual({
            title: 1,
            left: 1,
            right: 1,
            below: true,
            wide: true,
            middle: true,
            cut: false,
            inside: true,
          });
        expect(await beforeCross(dialog), `${name} at ${width}px`).toBeGreaterThanOrEqual(4);
      }
    }
  });

const amountOf = (page: Page) => page.locator('[data-slot="quick-action-amount"] input');

test('a valuation and a rate are refused empty and written by Enter', async ({ page, person }) => {
  const { asset } = await records(person);
  await page.goto('/sign-in');
  await person.openSession(page);
  const writes: string[] = [];
  page.on('request', (r) => {
    if (['POST', 'PUT'].includes(r.method()) && /valuations|manual/.test(r.url()))
      writes.push(new URL(r.url()).pathname);
  });
  const save = page.locator('[data-slot="quick-action-confirm"]');
  for (const [path, by, refusal, written] of [
    [
      `/assets/${asset}`,
      'asset-revalue-open',
      'Оценка должна быть больше нуля',
      `/assets/${asset}/valuations`,
    ],
    ['/settings/rates', 'rates-set-manual', 'Укажите курс больше нуля', '/rates/manual'],
  ] as const) {
    writes.length = 0;
    await page.goto(path);
    await page.getByTestId(by).first().click();
    const dialog = page.getByRole('dialog');
    await expect(amountOf(page)).toBeFocused();
    await save.click();
    await expect(dialog).toContainText(refusal);
    await expect(amountOf(page)).toHaveAttribute('aria-invalid', 'true');
    await expect(amountOf(page)).toBeFocused();
    expect(writes).toEqual([]);
    await page.keyboard.type('1,25');
    await expect(dialog).not.toContainText(refusal);
    await page.keyboard.press('Enter');
    await expect(dialog).toBeHidden();
    expect(writes).toEqual([written]);
  }
});

test('large text leaves every emoji its own place, and every title clear of the cross', async ({
  page,
  person,
}) => {
  const { account } = await records(person);
  await largeText(page);
  /* The balance comes back refused once there is a connection, and nobody has its form open. */
  await page.addInitScript(() => {
    const { fetch } = window;
    window.fetch = async (input, init) =>
      init?.method === 'POST' && String(input).includes('/balances')
        ? Response.json({ code: 'not_newest', message: 'Refused' }, { status: 409 })
        : fetch(input, init);
  });
  await page.setViewportSize({ width: 320, height: 844 });
  await page.goto('/sign-in');
  await person.openSession(page);

  await page.goto('/settings');
  await page.getByTestId('settings-avatar').click();
  const dialog = page.getByRole('dialog');
  const grid = page.getByTestId('avatar-emoji');
  for (const width of [320, 390]) {
    await page.setViewportSize({ width, height: 844 });
    await expect
      .poll(() =>
        grid.evaluate((el) => {
          const words = (button: Element) => {
            const range = document.createRange();
            range.selectNodeContents(button);
            return range.getBoundingClientRect();
          };
          const room = el.getBoundingClientRect();
          return [...el.querySelectorAll('button')].filter((button) => {
            const own = button.getBoundingClientRect();
            const face = words(button);
            return (
              face.left < own.left ||
              face.right > own.right ||
              own.left < room.left - 1 ||
              own.right > room.right + 1
            );
          }).length;
        }),
      )
      .toBe(0);
    expect(await beforeCross(dialog)).toBeGreaterThanOrEqual(4);
  }

  /* At the usual size the rows are as long as they were. */
  await page.evaluate(() => (document.documentElement.style.fontSize = ''));
  for (const [width, inRow] of [
    [320, 6],
    [390, 6],
    [1440, 9],
  ] as const) {
    await page.setViewportSize({ width, height: 844 });
    await expect
      .poll(() => grid.evaluate((el) => getComputedStyle(el).gridTemplateColumns.split(' ').length))
      .toBe(inRow);
  }

  await page.setViewportSize({ width: 320, height: 844 });
  await page.goto(`/accounts/${account}`);
  await page.getByTestId('account-record').click();
  await amountOf(page).fill('17');
  await page.context().setOffline(true);
  await page.locator('[data-slot="quick-action-confirm"]').click();
  await expect(dialog).toBeHidden();
  await page.context().setOffline(false);
  await page.getByTestId('unsaved-notice').click();
  await expect(page.getByTestId('unsaved-sheet')).toBeVisible();
  await expect.poll(() => beforeCross(dialog)).toBeGreaterThanOrEqual(4);
});

test.describe('by touch', () => {
  test.use({ hasTouch: true, isMobile: true });

  test('a date that is missing is told at its edge, where no picker opens', async ({
    page,
    person,
  }) => {
    const { asset } = await records(person);
    await page.goto('/sign-in');
    await person.openSession(page);
    await page.goto(`/assets/${asset}`);
    expect(await page.evaluate(() => matchMedia('(pointer: coarse)').matches)).toBe(true);
    await page.getByTestId('asset-revalue-open').first().tap();
    await amountOf(page).fill('1,25');
    const row = page.getByTestId('valuation-date');
    await row.locator('input').fill('');
    await page.locator('[data-slot="quick-action-confirm"]').tap();
    await expect(row).toBeFocused();
    await expect(row).toContainText('Укажите дату');
    await expect(row).toHaveRole('group');
    await expect(row).toHaveAccessibleName('На какой день');
    await expect(row.locator('input')).toHaveValue('');
  });
});
