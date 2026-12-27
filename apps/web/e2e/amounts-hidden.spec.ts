import type { Page } from '@playwright/test';
import { expect, test, type Person } from './fixtures/local';
import { client } from './support/demo-user';

/**
 * Hidden amounts in the built PWA (phase 6, spec §3), in Chromium and WebKit:
 * the two moments a component test cannot vouch for, the first frames of a
 * cold start and a second window of the same browser.
 */

/** The opening balance of the fixture's account, as either half of the figure prints it. */
const AMOUNT = '734';

/** Notes any amount whenever it is readable, even for one frame, from the first byte on. */
const watch = (page: Page) =>
  page.addInitScript((amount) => {
    const seen = window as unknown as { amountSeen: boolean };
    seen.amountSeen = false;
    // Ids and addresses are random and may hold the same digits; nobody reads those.
    const spoken = ['aria-label', 'aria-valuetext', 'aria-description', 'title', 'alt', 'value'];
    const look = () => {
      if (seen.amountSeen) return;
      const text = [document.title, document.body?.textContent ?? ''];
      for (const el of document.querySelectorAll(spoken.map((a) => `[${a}]`).join()))
        text.push(...spoken.map((a) => el.getAttribute(a) ?? ''));
      for (const el of document.querySelectorAll('input, textarea'))
        text.push((el as HTMLInputElement).value);
      // The known one, however it is printed, and anything a currency sign stands before.
      seen.amountSeen = text.some((t) => t.includes(amount) || /[$€₽]\s?\d/.test(t));
    };
    new MutationObserver(look).observe(document, {
      subtree: true,
      childList: true,
      characterData: true,
      attributes: true,
    });
  }, AMOUNT);
const amountSeen = (page: Page) =>
  page.evaluate(() => (window as unknown as { amountSeen: boolean }).amountSeen);

/** The choice reached the device. The page masks first and writes after, so its look does not tell. */
const hiddenOnDevice = (page: Page) =>
  page.evaluate(
    () =>
      new Promise<boolean>((resolve, reject) => {
        const request = indexedDB.open('magermoney-privacy');
        request.onerror = () => reject(request.error);
        request.onsuccess = () => {
          const db = request.result;
          const rows = db.transaction('owners').objectStore('owners').getAll();
          rows.onsuccess = () => {
            db.close();
            resolve(rows.result.some((row: { hidden: boolean }) => row.hidden));
          };
        };
      }),
  );

/** Two months before now: a total from the sheet, then a close, so there is a change and its reasons. */
async function closeMonths(userId: string, accountId: string) {
  const admin = client('E2E_SUPABASE_SERVICE_ROLE_KEY');
  const now = new Date();
  const first = (back: number) =>
    new Date(Date.UTC(now.getFullYear(), now.getMonth() - back, 1)).toISOString().slice(0, 10);
  const months = [2, 1].map((back) => ({ back, id: crypto.randomUUID() }));
  const insert = async (table: string, rows: Record<string, unknown>[]) => {
    const { error } = await admin.from(table).insert(rows);
    if (error) throw new Error(`Could not seed ${table}`);
  };
  await insert(
    'snapshots',
    months.map(({ back, id }) => ({
      id,
      user_id: userId,
      month: first(back),
      kind: 'closed',
      taken_on: first(back - 1),
      planned_outgo_usd: '120',
      comment: `Осталось $ ${AMOUNT}`,
    })),
  );
  await insert(
    'snapshot_balances',
    months.map(({ back, id }) => ({
      snapshot_id: id,
      user_id: userId,
      account_id: accountId,
      amount: back === 1 ? '734.29' : '512.4',
      currency: 'USD',
    })),
  );
  await insert(
    'snapshot_rates',
    months.flatMap(({ id }) =>
      [
        ['EUR', '1.1'],
        ['RUB', '0.01'],
      ].map(([base, value]) => ({ snapshot_id: id, user_id: userId, base, value_in_usd: value })),
    ),
  );
  return first(1).slice(0, 7);
}

/** One of each thing the Plan is made of, every one of them with the amount in it. */
async function makePlan(person: Person) {
  const add = async (path: string, body: object) =>
    ((await (await person.api('POST', path, body)).json()) as { id: string }).id;
  const since = { currency: 'USD', activeFrom: '2026-01-01' };
  const source = await add('/income-sources', {
    ...since,
    name: 'Hidden source',
    grossAmount: '734.29',
    payDays: [10],
  });
  await add('/inflows', {
    incomeSourceId: source,
    amount: '734.29',
    currency: 'USD',
    receivedOn: '2026-01-10',
    note: `Пришло ${AMOUNT}`,
  });
  const expense = await add('/expenses', {
    ...since,
    name: 'Hidden expense',
    categoryName: 'Hidden category',
    amount: '734.29',
    period: 'monthly',
    isEssential: true,
  });
  const budget = await add('/budgets', { ...since, name: 'Hidden budget', monthlyLimit: '734.29' });
  return { source, expense, budget };
}

test('a cold start never shows an amount that was hidden before it', async ({ page, person }) => {
  const account = await person.createAccount('Hidden amounts account');
  await person.api('PATCH', '/me', { defaultCurrency: 'USD' });
  const month = await closeMonths(person.id, account.id);
  const plan = await makePlan(person);
  const row = page.getByRole('link', { name: account.name });
  const stage = page.locator('[data-slot="relief-stage"]');
  const screens = [
    { path: '/accounts', holds: row },
    { path: '/', holds: page.getByTestId('capital-total'), relief: true },
    { path: `/accounts/${account.id}`, holds: page.getByTestId('account-card'), relief: true },
    { path: `/results/${month}`, holds: page.getByTestId('month-change'), relief: true },
    { path: '/plan', holds: page.getByTestId('income-net') },
    { path: '/plan?tab=expenses', holds: page.getByTestId('expenses-planned') },
    { path: '/plan?tab=budgets', holds: page.getByTestId('budgets-total') },
    {
      path: `/plan/income/${plan.source}`,
      holds: page.getByTestId('source-net-monthly'),
      plain: true,
    },
    { path: `/plan/income/${plan.source}/edit`, holds: page.getByTestId('source-form') },
    { path: `/plan/expenses/${plan.expense}/edit`, holds: page.getByTestId('expense-form') },
    { path: `/plan/budgets/${plan.budget}/edit`, holds: page.getByTestId('budget-form') },
  ];
  await watch(page);
  await page.goto('/sign-in');
  await person.openSession(page);

  // The watcher does see the amounts of each screen while they are shown, or the rest proves nothing.
  for (const { path, holds, relief } of screens) {
    await page.goto(path);
    await expect(holds).toBeVisible();
    if (relief) await expect(stage).not.toHaveAttribute('data-masked');
    await expect.poll(() => amountSeen(page)).toBe(true);
  }

  await page.goto('/settings');
  const setting = page.getByTestId('settings-hide-amounts');
  await setting.focus();
  await page.keyboard.press('Space');
  await expect(setting).toBeChecked();
  await expect.poll(() => hiddenOnDevice(page)).toBe(true);

  for (const { path, holds, relief, plain } of screens) {
    await page.goto(path);
    await expect(holds).toContainText('••••');
    // A sum inside a line of text is only the mask; a figure of its own says it in words too.
    if (!plain) await expect(holds).toContainText('Сумма скрыта');
    if (relief) {
      await expect(stage).toHaveAttribute('data-masked', 'true');
      await expect(stage.locator('input')).toHaveCount(0);
    }
    if (path === '/')
      await expect(page.getByTestId('home-hide-amounts')).toHaveAttribute('aria-pressed', 'true');
    // Until the scene has taken over from the drawing, or it was not going to.
    await page.waitForLoadState('networkidle');
    expect(await amountSeen(page), path).toBe(false);
  }
});

test('the scene of hidden amounts is one still picture, whatever they are and however it was reached', async ({
  page,
  person,
}) => {
  const account = await person.createAccount('Scene account');
  await person.api('PATCH', '/me', { defaultCurrency: 'USD' });
  await closeMonths(person.id, account.id);
  /* Frames asked of WebGL, from before the first script of the page. */
  await page.addInitScript(() => {
    const seen = window as unknown as { draws: number };
    seen.draws = 0;
    const gl = WebGL2RenderingContext.prototype as unknown as Record<string, () => unknown>;
    for (const name of Object.getOwnPropertyNames(gl).filter((key) => key.startsWith('draw'))) {
      const draw = Object.getOwnPropertyDescriptor(gl, name)?.value as (...a: unknown[]) => unknown;
      if (typeof draw !== 'function') continue;
      gl[name] = function (this: unknown, ...args: unknown[]) {
        seen.draws += 1;
        return draw.apply(this, args);
      };
    }
  });
  const draws = () => page.evaluate(() => (window as unknown as { draws: number }).draws);
  const stage = page.locator('[data-slot="relief-stage"]');
  /** The canvas once a second has gone by with nothing drawn on it. */
  const picture = async () => {
    await expect(stage).toHaveAttribute('data-state', 'scene', { timeout: 15_000 });
    let last = -1;
    await expect
      .poll(
        async () => {
          const before = last;
          last = await draws();
          return last === before;
        },
        { intervals: [1000], timeout: 20_000 },
      )
      .toBe(true);
    expect(last).toBeGreaterThan(0);
    return (await stage.screenshot({ animations: 'disabled' })).toString('base64');
  };
  const same = async (what: string, wanted: string) =>
    expect((await picture()) === wanted, what).toBe(true);

  await page.goto('/sign-in');
  await person.openSession(page);
  await page.goto('/');
  const rich = await picture();
  const eye = page.getByTestId('home-hide-amounts');
  await eye.click();
  await expect(stage).toHaveAttribute('data-masked', 'true');
  const hidden = await picture();
  expect(hidden === rich).toBe(false);
  await expect.poll(() => hiddenOnDevice(page)).toBe(true);

  await page.reload();
  await same('after a cold start', hidden);
  await person.api('POST', `/accounts/${account.id}/balances`, { amount: '3' });
  await page.reload();
  await same('with next to nothing left', hidden);

  await eye.click();
  await expect(stage).not.toHaveAttribute('data-masked');
  expect((await picture()) === rich).toBe(false);
});

test('pressing the eye moves nothing on Home', async ({ page, person }) => {
  const account = await person.createAccount('Still account');
  await person.api('PATCH', '/me', { defaultCurrency: 'USD' });
  await closeMonths(person.id, account.id);
  await page.goto('/sign-in');
  await person.openSession(page);
  for (const width of [390, 320]) {
    await page.setViewportSize({ width, height: 844 });
    await page.goto('/');
    const eye = page.getByTestId('home-hide-amounts');
    await expect(eye).toHaveAttribute('aria-pressed', 'false');
    await expect(page.locator('[data-slot="reason-bars"]')).toBeVisible();
    await page.evaluate(() => document.fonts.ready);
    await page.waitForLoadState('networkidle');
    const box = (await eye.boundingBox())!;
    expect([box.width, box.height]).toEqual([44, 44]);
    const places = () =>
      page
        .locator('main [data-testid]:not([data-amount] *)')
        .evaluateAll((all) =>
          all.map((el) => [
            (el as HTMLElement).dataset.testid,
            Math.round(el.getBoundingClientRect().top + scrollY),
          ]),
        );
    const shown = await places();
    expect(shown.length).toBeGreaterThan(10);
    await eye.click();
    await expect(page.getByTestId('capital-total')).toContainText('Сумма скрыта');
    expect(await places(), String(width)).toEqual(shown);
    expect(await eye.boundingBox()).toEqual(box);
    await eye.click();
    await expect(eye).toHaveAttribute('aria-pressed', 'false');
  }
});

test('hiding in one window hides the other, whose reveal and draft are its own', async ({
  page,
  person,
  otherTab,
}) => {
  const account = await person.createAccount('Two windows account');
  await page.goto('/sign-in');
  await person.openSession(page);
  await page.goto('/');
  const eye = page.getByTestId('home-hide-amounts');
  await expect(eye).toHaveAttribute('aria-pressed', 'false');

  const other = await otherTab(`/accounts/${account.id}`);
  const card = other.getByTestId('account-card');
  await expect(card).toContainText(AMOUNT);

  // From the keyboard, and the other window follows without being touched.
  await eye.focus();
  await page.keyboard.press('Enter');
  await expect(eye).toHaveAttribute('aria-pressed', 'true');
  await expect(card).toContainText('Сумма скрыта');
  await expect(card).not.toContainText(AMOUNT);

  // Typing is what the other window asks for, and only there.
  await other.getByTestId('account-record').click();
  const field = other.locator('[data-slot="quick-action-amount"] [data-slot="hidden-field"]');
  const amount = other.locator('[data-slot="quick-action-amount"] input');
  await expect(field).toBeVisible();
  await expect(amount).toHaveCount(0);
  await expect(other.getByTestId('balance-note')).toHaveCount(0);
  const reveal = other.getByTestId('reveal-amounts').getByRole('button', { name: 'Показать' });
  await field.click();
  await reveal.click();
  await expect(amount).toBeFocused();
  await amount.fill('55');
  await expect(eye).toHaveAttribute('aria-pressed', 'true');

  // Hiding again takes the reveal back, and the draft waits off the page.
  await eye.click();
  await expect(eye).toHaveAttribute('aria-pressed', 'false');
  await eye.click();
  await expect(eye).toHaveAttribute('aria-pressed', 'true');
  await expect(field).toBeVisible();
  await expect(amount).toHaveCount(0);

  await field.click();
  await reveal.click();
  await expect(amount).toHaveValue('55');
});

/** Leaves the tab and comes back to it, the way switching to another app does. */
const awayAndBack = (page: Page) =>
  page.evaluate(async () => {
    const turn = (state: string) => {
      Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => state });
      document.dispatchEvent(new Event('visibilitychange'));
    };
    turn('hidden');
    await new Promise((resolve) => setTimeout(resolve, 100));
    turn('visible');
    window.dispatchEvent(new Event('focus'));
  });

test('with a lapsed token and no network, a person who hid nothing keeps the amounts and records a balance', async ({
  page,
  person,
  whileOffline,
}) => {
  const account = await person.createAccount('Offline account');
  const balances = `/accounts/${account.id}/balances`;
  const rows = async () => (await (await person.api('GET', balances)).json()).length;
  const before = await rows();
  await page.goto('/sign-in');
  await person.openSession(page);
  await page.goto(`/accounts/${account.id}`);
  const card = page.getByTestId('account-card');
  await expect(card).toContainText(AMOUNT);
  await page.evaluate(() => {
    const seen = window as unknown as { maskSeen: boolean };
    seen.maskSeen = false;
    new MutationObserver(() => {
      seen.maskSeen ||= document.body.textContent!.includes('••••');
    }).observe(document, { subtree: true, childList: true, characterData: true });
  });

  await whileOffline(async () => {
    await page.evaluate(() => {
      const key = Object.keys(localStorage).find((name) => /^sb-.*-auth-token$/.test(name))!;
      const session = JSON.parse(localStorage.getItem(key)!);
      const [head, body, signature] = session.access_token.split('.');
      const claims = JSON.parse(atob(body.replace(/-/g, '+').replace(/_/g, '/')));
      const exp = Math.floor(Date.now() / 1000) - 60;
      const lapsed = btoa(JSON.stringify({ ...claims, exp }))
        .replace(/\+/g, '-')
        .replace(/\//g, '_')
        .replace(/=+$/, '');
      session.access_token = [head, lapsed, signature].join('.');
      session.expires_at = exp;
      localStorage.setItem(key, JSON.stringify(session));
    });
    await awayAndBack(page);
    // Longer than any read of the session or the setting may take.
    await page.waitForTimeout(4500);
    await expect(card).toContainText(AMOUNT);

    await page.getByTestId('account-record').click();
    const amount = page.locator('[data-slot="quick-action-amount"] input');
    const note = page.getByTestId('balance-note').locator('input');
    await amount.fill('17');
    await note.fill('в дороге');
    for (const input of [amount, note]) {
      await input.focus();
      await input.evaluate((el: HTMLInputElement) => el.setSelectionRange(1, 1));
      await awayAndBack(page);
      await page.waitForTimeout(300);
      await expect(input).toBeFocused();
      expect(await input.evaluate((el: HTMLInputElement) => el.selectionStart)).toBe(1);
    }
    await page.locator('[data-slot="quick-action-confirm"]').click();
    await expect(page.getByTestId('balance-form')).toBeHidden();
    await expect(card).toContainText('17');
    expect(await page.evaluate(() => (window as unknown as { maskSeen: boolean }).maskSeen)).toBe(
      false,
    );
    expect(await rows()).toBe(before);
  });
  await expect.poll(rows, { timeout: 15_000 }).toBe(before + 1);
});

test('the question to show amounts fits a small phone with text twice as large', async ({
  page,
  person,
}) => {
  const account = await person.createAccount('Large text account');
  await page.setViewportSize({ width: 320, height: 568 });
  await page.goto('/sign-in');
  await person.openSession(page);
  await page.goto('/');
  await page.getByTestId('home-hide-amounts').click();
  await expect.poll(() => hiddenOnDevice(page)).toBe(true);
  await page.goto(`/accounts/${account.id}`);
  await page.evaluate(() => (document.documentElement.style.fontSize = '200%'));
  await page.getByTestId('account-record').click();
  await page.locator('[data-slot="quick-action-amount"] [data-slot="hidden-field"]').click();
  const dialog = page.getByTestId('reveal-amounts');
  await expect(dialog).toBeVisible();
  await expect
    .poll(async () => {
      const box = (await dialog.boundingBox())!;
      return [box.x, box.y, 320 - box.x - box.width, 568 - box.y - box.height].every((g) => g >= 8);
    })
    .toBe(true);
  expect(await dialog.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
  // Each part can be scrolled to in full, and nothing in it is cut off at the side.
  const parts = [
    dialog.getByRole('heading'),
    dialog.getByRole('button', { name: 'Оставить скрытыми' }),
    dialog.getByRole('button', { name: 'Показать' }),
  ];
  for (const part of parts) {
    await part.scrollIntoViewIfNeeded();
    await expect(part).toBeInViewport({ ratio: 1 });
    expect(await part.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
  }
  await parts[2]!.click();
  await expect(page.locator('[data-slot="quick-action-amount"] input')).toBeFocused();
});
