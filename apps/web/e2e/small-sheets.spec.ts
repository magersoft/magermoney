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

for (const text of [100, 200] as const)
  test(`the small sheets stand as the balance sheet does, text ${text}%`, async ({
    page,
    person,
  }) => {
    const sheets = SHEETS(await records(person));
    if (text === 200)
      await page.addInitScript(() =>
        document.addEventListener('DOMContentLoaded', () => {
          document.documentElement.style.fontSize = '200%';
        }),
      );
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
